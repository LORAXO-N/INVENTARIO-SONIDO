-- Ejecutar DESPUÉS de crear el usuario en Authentication → Users:
--   correo:      cord.semillero@semillero.app
--   contraseña:  la que tú elijas (mínimo 6 caracteres)
--   y marca «Auto Confirm User».
insert into perfiles (id, nombre, rol)
select id, 'Cord.Semillero', 'maestro'
  from auth.users
 where email = 'cord.semillero@semillero.app'
on conflict (id) do update set rol = 'maestro', nombre = 'Cord.Semillero';
