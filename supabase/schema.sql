-- =====================================================================
--  Inventario Semillero · esquema para Supabase
--  Pégalo completo en  Supabase → SQL Editor → New query → Run
--  Se puede volver a ejecutar sin borrar datos.
-- =====================================================================

-- ---------- Tablas ----------
create table if not exists perfiles (
  id     uuid primary key references auth.users(id) on delete cascade,
  nombre text not null,
  rol    text not null check (rol in ('maestro','usuario','bodega','it'))
);
create unique index if not exists perfiles_nombre_uq on perfiles (lower(nombre));

-- Copia cifrada de la contraseña (solo la lee la Edge Function; el navegador no tiene acceso)
create table if not exists claves (
  id uuid primary key references auth.users(id) on delete cascade,
  pw text not null
);

create table if not exists bodegas (
  id     bigint generated always as identity primary key,
  nombre text not null unique
);
create unique index if not exists bodegas_nombre_uq on bodegas (lower(nombre));

create table if not exists materiales (
  correlativo text primary key,
  tipo        text not null check (tipo in ('video','sonido','instrumento')),
  nombre      text not null,
  imagen      text not null default '',
  estado      text not null default 'Sin Bodega'
              check (estado in ('En Stock','En Préstamo','En Mal estado','Sin Bodega')),
  creado      timestamptz not null default now()
);

create table if not exists material_bodegas (
  correlativo text   not null references materiales(correlativo) on delete cascade on update cascade,
  bodega_id   bigint not null references bodegas(id) on delete cascade,
  primary key (correlativo, bodega_id)
);

create table if not exists vales (
  id      text primary key,
  fecha   timestamptz not null default now(),
  tipo    text not null check (tipo in ('Salida','Entrada')),
  items   jsonb not null,
  persona text not null,
  nota    text not null default '',
  usuario text not null,
  rol     text not null
);

create table if not exists tickets (
  id           text primary key,
  fecha        timestamptz not null default now(),
  item         jsonb not null,
  descripcion  text not null,
  estado       text not null default 'Abierto' check (estado in ('Abierto','Cerrado')),
  usuario      text not null,
  rol          text not null,
  cierre_nota  text,
  cerrado_por  text,
  fecha_cierre timestamptz
);

create table if not exists contadores (clave text primary key, valor int not null default 0);
insert into contadores (clave) values ('VD'),('SN'),('INS'),('VL'),('TK') on conflict do nothing;

-- Materiales con la lista de nombres de sus bodegas (se consulta desde el navegador)
create or replace view v_materiales with (security_invoker = true) as
select m.correlativo, m.tipo, m.nombre, m.imagen, m.estado, m.creado,
       coalesce((select array_agg(b.nombre order by b.nombre)
                   from material_bodegas mb join bodegas b on b.id = mb.bodega_id
                  where mb.correlativo = m.correlativo), '{}') as bodegas
  from materiales m;

-- ---------- Funciones internas ----------
create or replace function mi_rol() returns text
language sql stable security definer set search_path = public as $$
  select rol from perfiles where id = auth.uid()
$$;

create or replace function mi_nombre() returns text
language sql stable security definer set search_path = public as $$
  select nombre from perfiles where id = auth.uid()
$$;

create or replace function exige(p_roles text[]) returns void
language plpgsql stable security definer set search_path = public as $$
declare v_rol text := mi_rol();
begin
  if v_rol is null then raise exception 'Sesión inválida'; end if;
  if not (v_rol = any(p_roles)) then raise exception 'Sin permiso'; end if;
end $$;

-- Sin bodegas -> «Sin Bodega»; con bodegas -> «En Stock». No toca Préstamo ni Mal estado.
create or replace function normaliza(p_corr text default null) returns void
language sql security definer set search_path = public as $$
  update materiales
     set estado = case when exists (select 1 from material_bodegas mb where mb.correlativo = materiales.correlativo)
                       then 'En Stock' else 'Sin Bodega' end
   where estado in ('En Stock','Sin Bodega')
     and (p_corr is null or correlativo = p_corr);
$$;

create or replace function fija_bodegas(p_corr text, p_b text[]) returns void
language plpgsql security definer set search_path = public as $$
declare v_faltan int;
begin
  select count(*) into v_faltan from unnest(p_b) x where not exists (select 1 from bodegas where nombre = x);
  if v_faltan > 0 then raise exception 'Bodega inexistente'; end if;
  delete from material_bodegas where correlativo = p_corr;
  insert into material_bodegas (correlativo, bodega_id)
    select p_corr, b.id from bodegas b where b.nombre = any(p_b);
end $$;

create or replace function bodegas_de(p_corr text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(string_agg(b.nombre, ', ' order by b.nombre), '')
    from material_bodegas mb join bodegas b on b.id = mb.bodega_id
   where mb.correlativo = p_corr
$$;

-- ---------- Bodegas (solo IT y Maestro) ----------
create or replace function crear_bodega(p_nombre text) returns text
language plpgsql security definer set search_path = public as $$
declare v_n text := btrim(coalesce(p_nombre, ''));
begin
  perform exige(array['it','maestro']);
  if v_n = '' or position('/' in v_n) > 0 then raise exception 'Escribe un nombre de bodega válido (sin «/»)'; end if;
  if exists (select 1 from bodegas where lower(nombre) = lower(v_n)) then raise exception 'Esa bodega ya existe'; end if;
  insert into bodegas (nombre) values (v_n);
  return v_n;
end $$;

create or replace function eliminar_bodega(p_nombre text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform exige(array['it','maestro']);
  delete from bodegas where nombre = p_nombre;      -- los materiales pierden esa bodega
  perform normaliza();
end $$;

-- ---------- Materiales (Bodega, IT y Maestro) ----------
create or replace function crear_material(p_tipo text, p_nombre text, p_imagen text default '', p_bodegas text[] default '{}')
returns text language plpgsql security definer set search_path = public as $$
declare v_pref text; v_n int; v_corr text;
begin
  perform exige(array['bodega','it','maestro']);
  if p_tipo not in ('video','sonido','instrumento') or btrim(coalesce(p_nombre, '')) = '' then
    raise exception 'Escribe el nombre del material';
  end if;
  v_pref := case p_tipo when 'video' then 'VD' when 'sonido' then 'SN' else 'INS' end;
  update contadores set valor = valor + 1 where clave = v_pref returning valor into v_n;
  v_corr := v_pref || '-' || lpad(v_n::text, 4, '0');
  insert into materiales (correlativo, tipo, nombre, imagen)
    values (v_corr, p_tipo, btrim(p_nombre), case when p_imagen like 'data:image/%' then p_imagen else '' end);
  perform fija_bodegas(v_corr, coalesce(p_bodegas, '{}'));
  perform normaliza(v_corr);
  return v_corr;
end $$;

create or replace function editar_material(p_corr text, p_nombre text default null, p_imagen text default null,
                                           p_bodegas text[] default null, p_estado text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_m materiales; v_rol text := mi_rol(); v_nb int;
begin
  perform exige(array['bodega','it','maestro']);
  select * into v_m from materiales where correlativo = upper(btrim(p_corr)) for update;
  if not found then raise exception 'No existe'; end if;

  if p_bodegas is not null then
    select count(distinct x) into v_nb from unnest(p_bodegas) x;
  else
    select count(*) into v_nb from material_bodegas where correlativo = v_m.correlativo;
  end if;

  if p_estado is not null and p_estado <> v_m.estado then
    if p_estado not in ('En Stock','En Préstamo','En Mal estado') then raise exception 'Estado no válido'; end if;
    if v_rol = 'bodega' and (v_m.estado not in ('En Stock','En Préstamo') or p_estado not in ('En Stock','En Préstamo')) then
      raise exception 'Bodega solo puede cambiar entre «En Stock» y «En Préstamo»';
    end if;
    if p_estado = 'En Préstamo' and v_nb = 0 then raise exception 'Asigna una bodega antes de marcarlo en préstamo'; end if;
  end if;

  if btrim(coalesce(p_nombre, '')) <> '' then
    update materiales set nombre = btrim(p_nombre) where correlativo = v_m.correlativo;
  end if;
  if p_imagen like 'data:image/%' then
    update materiales set imagen = p_imagen where correlativo = v_m.correlativo;
  end if;
  if p_bodegas is not null then perform fija_bodegas(v_m.correlativo, p_bodegas); end if;
  if p_estado is not null and p_estado <> v_m.estado then
    update materiales set estado = p_estado where correlativo = v_m.correlativo;
  end if;
  perform normaliza(v_m.correlativo);
end $$;

create or replace function eliminar_material(p_corr text) returns void
language plpgsql security definer set search_path = public as $$
declare v_e text;
begin
  perform exige(array['bodega','it','maestro']);
  select estado into v_e from materiales where correlativo = upper(btrim(p_corr)) for update;
  if not found then raise exception 'No existe'; end if;
  if v_e = 'En Préstamo' then raise exception 'Está en préstamo: registra su Entrada antes de eliminarlo'; end if;
  delete from materiales where correlativo = upper(btrim(p_corr));
end $$;

-- ---------- Vales (cualquier perfil; uno o varios materiales) ----------
create or replace function registrar_vale(p_tipo text, p_persona text, p_nota text, p_items jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_it jsonb; v_c text; v_m materiales; v_n int; v_id text; v_mal boolean;
  v_vistos text[] := '{}'; v_lista jsonb := '[]';
begin
  perform exige(array['usuario','bodega','it','maestro']);
  if p_tipo not in ('Salida','Entrada') or btrim(coalesce(p_persona, '')) = ''
     or p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Escribe al menos un correlativo, el tipo de vale y la persona';
  end if;
  if jsonb_array_length(p_items) > 30 then raise exception 'Máximo 30 materiales por vale'; end if;

  for v_it in select * from jsonb_array_elements(p_items) loop      -- 1) validar todo
    v_c := upper(btrim(coalesce(v_it->>'correlativo', '')));
    continue when v_c = '';
    select * into v_m from materiales where correlativo = v_c for update;
    if not found then raise exception '%: correlativo no encontrado', v_c; end if;
    if v_c = any(v_vistos) then raise exception '%: está repetido en el vale', v_c; end if;
    v_vistos := v_vistos || v_c;
    if p_tipo = 'Salida' and v_m.estado <> 'En Stock' then
      raise exception '%: no se puede sacar, está «%»', v_c, v_m.estado;
    end if;
    if p_tipo = 'Entrada' and v_m.estado = 'En Stock' then
      raise exception '%: ya está en stock, no tiene salida pendiente', v_c;
    end if;
  end loop;
  if cardinality(v_vistos) = 0 then raise exception 'Escribe al menos un correlativo'; end if;

  for v_it in select * from jsonb_array_elements(p_items) loop      -- 2) aplicar
    v_c := upper(btrim(coalesce(v_it->>'correlativo', '')));
    continue when v_c = '';
    select * into v_m from materiales where correlativo = v_c;
    v_mal := coalesce((v_it->>'mal')::boolean, false);
    if p_tipo = 'Salida' then
      update materiales set estado = 'En Préstamo' where correlativo = v_c;
    else
      update materiales set estado = case when v_mal or v_m.estado = 'En Mal estado'
                                          then 'En Mal estado' else 'En Stock' end
       where correlativo = v_c;
    end if;
    perform normaliza(v_c);
    v_lista := v_lista || jsonb_build_array(jsonb_build_object(
      'correlativo', v_c, 'nombre', v_m.nombre, 'bodega', bodegas_de(v_c)));
  end loop;

  update contadores set valor = valor + 1 where clave = 'VL' returning valor into v_n;
  v_id := 'VL-' || lpad(v_n::text, 4, '0');
  insert into vales (id, tipo, items, persona, nota, usuario, rol)
    values (v_id, p_tipo, v_lista, btrim(p_persona), btrim(coalesce(p_nota, '')), mi_nombre(), mi_rol());
  return v_id;
end $$;

-- ---------- Tickets (crear: cualquiera · cerrar: IT y Maestro) ----------
create or replace function crear_ticket(p_corr text, p_desc text) returns text
language plpgsql security definer set search_path = public as $$
declare v_m materiales; v_n int; v_id text;
begin
  perform exige(array['usuario','bodega','it','maestro']);
  if btrim(coalesce(p_desc, '')) = '' then raise exception 'Describe la falla'; end if;
  select * into v_m from materiales where correlativo = upper(btrim(p_corr)) for update;
  if not found then raise exception 'Correlativo no encontrado'; end if;
  update materiales set estado = 'En Mal estado' where correlativo = v_m.correlativo;
  update contadores set valor = valor + 1 where clave = 'TK' returning valor into v_n;
  v_id := 'TK-' || lpad(v_n::text, 4, '0');
  insert into tickets (id, item, descripcion, usuario, rol)
    values (v_id, jsonb_build_object('correlativo', v_m.correlativo, 'nombre', v_m.nombre,
                                     'bodega', bodegas_de(v_m.correlativo)),
            btrim(p_desc), mi_nombre(), mi_rol());
  return v_id;
end $$;

create or replace function cerrar_ticket(p_id text, p_nota text default '', p_restaurar boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare v_t tickets;
begin
  perform exige(array['it','maestro']);
  select * into v_t from tickets where id = p_id for update;
  if not found then raise exception 'No existe'; end if;
  if v_t.estado = 'Cerrado' then raise exception 'Ese ticket ya está cerrado'; end if;
  update tickets set estado = 'Cerrado', cierre_nota = btrim(coalesce(p_nota, '')),
                     cerrado_por = mi_nombre(), fecha_cierre = now()
   where id = p_id;
  if p_restaurar then
    update materiales set estado = 'En Stock'
     where correlativo = v_t.item->>'correlativo' and estado = 'En Mal estado';
    perform normaliza(v_t.item->>'correlativo');
  end if;
end $$;

-- ---------- Seguridad: el navegador solo LEE; todo lo que escribe pasa por las funciones ----------
alter table perfiles          enable row level security;
alter table claves            enable row level security;
alter table bodegas           enable row level security;
alter table materiales        enable row level security;
alter table material_bodegas  enable row level security;
alter table vales             enable row level security;
alter table tickets           enable row level security;
alter table contadores        enable row level security;

drop policy if exists leer_perfil    on perfiles;
drop policy if exists leer_bodegas   on bodegas;
drop policy if exists leer_materiales on materiales;
drop policy if exists leer_mb        on material_bodegas;
drop policy if exists leer_vales     on vales;
drop policy if exists leer_tickets   on tickets;
create policy leer_perfil     on perfiles         for select to authenticated using (id = auth.uid());
create policy leer_bodegas    on bodegas          for select to authenticated using (mi_rol() is not null);
create policy leer_materiales on materiales       for select to authenticated using (mi_rol() is not null);
create policy leer_mb         on material_bodegas for select to authenticated using (mi_rol() is not null);
create policy leer_vales      on vales            for select to authenticated using (mi_rol() is not null);
create policy leer_tickets    on tickets          for select to authenticated using (mi_rol() in ('it','maestro'));
-- «claves» y «contadores» no tienen políticas: nadie las lee desde el navegador.

grant usage on schema public to anon, authenticated;
revoke all on all tables in schema public from anon, authenticated;
grant select on perfiles, bodegas, materiales, material_bodegas, vales, tickets, v_materiales to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  mi_rol(),
  crear_bodega(text), eliminar_bodega(text),
  crear_material(text, text, text, text[]),
  editar_material(text, text, text, text[], text),
  eliminar_material(text),
  registrar_vale(text, text, text, jsonb),
  crear_ticket(text, text),
  cerrar_ticket(text, text, boolean)
to authenticated;

-- La Edge Function usa el rol service_role: debe poder leer y escribir las tablas.
-- (En proyectos nuevos de Supabase las tablas creadas con SQL no se abren solas.)
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
