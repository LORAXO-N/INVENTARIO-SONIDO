/* Inventario Semillero · GitHub Pages + Supabase */
const $=(s,r=document)=>r.querySelector(s), main=$("#main");
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const ESTADOS=["En Stock","En Préstamo","En Mal estado","Sin Bodega"], E3=ESTADOS.slice(0,3), LIBRES=["En Stock","En Préstamo"];
const TIPOS={video:"Video",sonido:"Sonido",instrumento:"Instrumentos"};
const ROLES_L={usuario:"Usuario",bodega:"Bodega",it:"IT",maestro:"Maestro"};
const esMovil=()=>matchMedia("(max-width:900px)").matches;
let ROL="",ES_IT=false;

/* ---------- Supabase ---------- */
const sb=supabase.createClient(SUPABASE_URL,SUPABASE_KEY);
const correo=u=>`${u.trim().toLowerCase()}@semillero.app`;
const db=async q=>{
  const {data,error}=await q;
  if(error){
    if(error.code==="PGRST301"||/jwt expired/i.test(error.message||"")){await sb.auth.signOut();location.reload()}
    throw new Error(error.message||"Ocurrió un error");
  }
  return data;
};
const rpc=(f,a)=>db(sb.rpc(f,a));
const admin=async body=>{
  const {data,error}=await sb.functions.invoke("admin-usuarios",{body});
  if(error){let m=error.message;try{const j=await error.context.json();if(j.error)m=j.error}catch(e){}throw new Error(m)}
  if(data?.error)throw new Error(data.error);
  return data;
};
const limpia=q=>q.replace(/[^\p{L}\p{N} ._-]/gu,"");
const buscarMat=q=>{const l=limpia(q);return l?db(sb.from("v_materiales").select("*").or(`correlativo.ilike.%${l}%,nombre.ilike.%${l}%`).order("correlativo").limit(6)):Promise.resolve([])};
const listaMat=tipo=>{let q=sb.from("v_materiales").select("*").order("correlativo");if(tipo)q=q.eq("tipo",tipo);return db(q)};
const listaBod=async()=>(await db(sb.from("bodegas").select("nombre").order("nombre"))).map(b=>b.nombre);
const fmt=f=>f?new Date(f).toLocaleString("es-GT",{timeZone:"America/Guatemala",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}):"";

/* ---------- Utilidades de interfaz ---------- */
const badge=e=>`<span class="badge b${ESTADOS.indexOf(e)}">${esc(e)}</span>`;
const thumb=m=>m.imagen?`<img class="thumb" src="${esc(m.imagen)}" alt="">`:`<div class="thumb none">—</div>`;
const filaMal=m=>m.estado==="En Mal estado"?' class="malo"':"";
const chips=m=>m.bodegas.length?m.bodegas.map(b=>`<span class="chip">${esc(b)}</span>`).join(""):`<span class="muted">—</span>`;
const perfil=r=>`${esc(r.usuario)}<br><small class="muted">${ROLES_L[r.rol]||""}</small>`;
const mats=items=>items.map(i=>`<div class="it"><span class="tag">${esc(i.correlativo)}</span> ${esc(i.nombre)}${i.bodega?` <small class="muted">${esc(i.bodega)}</small>`:""}</div>`).join("");
const debounce=(f,t=250)=>{let h;return(...a)=>{clearTimeout(h);h=setTimeout(()=>f(...a),t)}};
const toast=(m,bad)=>{const t=document.createElement("div");t.className="toast"+(bad?" bad":"");t.textContent=m;document.body.append(t);setTimeout(()=>t.remove(),3200)};
const run=async f=>{try{await f()}catch(e){toast(e.message,true)}};
function modal(html,clase=""){
  const o=document.createElement("div");o.className="overlay";
  o.innerHTML=`<div class="modal ${clase}"><button class="x" aria-label="Cerrar">✕</button>${html}</div>`;
  o.onclick=e=>{if(e.target===o||e.target.classList.contains("x"))o.remove()};
  document.body.append(o);return o;
}
/* Confirmación para todo lo que elimina (texto ya escapado) */
function confirmar(titulo,texto,boton,accion){
  const o=modal(`<h3>${esc(titulo)}</h3><p>${texto}</p>
    <div class="acciones"><button class="btn ghost" id="cn">Cancelar</button><button class="btn danger solid" id="cs">${esc(boton)}</button></div>`);
  $("#cn",o).onclick=()=>o.remove();
  $("#cs",o).onclick=()=>run(async()=>{await accion();o.remove()});
}
const resize=f=>new Promise(res=>{const r=new FileReader();r.onload=()=>{const i=new Image();i.onload=()=>{
  const s=Math.min(1,320/Math.max(i.width,i.height)),c=document.createElement("canvas");
  c.width=i.width*s;c.height=i.height*s;c.getContext("2d").drawImage(i,0,0,c.width,c.height);res(c.toDataURL("image/jpeg",.8))};i.src=r.result};r.readAsDataURL(f)});

/* ---------- Campo de correlativo (Vales y Ticket) ---------- */
const detalle=m=>`<div class="detalle">${thumb(m)}<div><span class="tag">${esc(m.correlativo)}</span><h3>${esc(m.nombre)}</h3>
  <div>${TIPOS[m.tipo]}. Bodegas: <strong>${esc(m.bodegas.join(", ")||"Ninguna")}</strong></div>${badge(m.estado)}</div></div>`;
const sug=m=>`<div class="sug" data-c="${esc(m.correlativo)}">${thumb(m)}<div><span class="tag">${esc(m.correlativo)}</span> ${esc(m.nombre)}<br><small class="muted">${esc(m.bodegas.join(", ")||"Sin bodega")}</small></div>${badge(m.estado)}</div>`;
function campoMaterial(host,quitable){
  const w=document.createElement("div");w.className="mat";
  w.innerHTML=`<div class="inline"><input placeholder="Escribe el correlativo" autocomplete="off" aria-label="Correlativo">${quitable?`<button type="button" class="btn ghost quitar" aria-label="Quitar material">✕</button>`:""}</div><div class="info"></div>
  <label class="chk malw"><input type="checkbox">Devuelto en mal estado</label>`;
  host.append(w);
  const inp=$("input",w),info=$(".info",w);
  const buscar=debounce(()=>run(async()=>{
    const q=inp.value.trim();
    if(!q){info.innerHTML="";return}
    const r=await buscarMat(q);
    const sel=r.find(m=>m.correlativo===q.toUpperCase());
    info.innerHTML=sel?detalle(sel):r.map(sug).join("")||`<p class="muted">Sin coincidencias.</p>`;
  }));
  inp.oninput=buscar;
  info.onclick=e=>{const s=e.target.closest(".sug");if(s){inp.value=s.dataset.c;buscar()}};
  if(quitable)$(".quitar",w).onclick=()=>w.remove();
  return w;
}

/* ---------- Vales ---------- */
function vales(){
  main.innerHTML=`<section class="card" id="vf"><h2>Nuevo vale</h2>
  <p class="lbl">Correlativo del material</p><div id="mats"></div>
  <button type="button" class="btn ghost" id="otro">Agregar otro material +</button>
  <div class="row"><label>Tipo de vale<select id="tipo"><option>Salida</option><option>Entrada</option></select></label>
  <label>Persona que retira o devuelve<input id="persona"></label></div>
  <label>Nota (opcional)<input id="nota"></label>
  <button class="btn" id="ok">Registrar vale</button></section>`;
  const f=$("#vf"),host=$("#mats");
  campoMaterial(host,false);
  $("#otro").onclick=()=>$("input",campoMaterial(host,true)).focus();
  $("#tipo").onchange=e=>f.classList.toggle("entrada",e.target.value==="Entrada");
  $("#ok").onclick=()=>run(async()=>{
    const items=[...host.querySelectorAll(".mat")].map(w=>({correlativo:$("input",w).value.trim(),mal:$(".malw input",w).checked})).filter(i=>i.correlativo);
    const id=await rpc("registrar_vale",{p_tipo:$("#tipo").value,p_persona:$("#persona").value,p_nota:$("#nota").value,p_items:items});
    toast(`Vale ${id} registrado`);vales();
  });
}

/* ---------- Ticket (nuevo) ---------- */
function ticket(){
  main.innerHTML=`<section class="card"><h2>Nuevo ticket</h2>
  <p class="lbl">Correlativo del material con falla</p><div id="mats"></div>
  <label>Descripción de la falla<textarea id="desc" rows="4"></textarea></label>
  <button class="btn" id="enviar">Enviar ticket</button></section>`;
  const host=$("#mats");campoMaterial(host,false);
  $("#enviar").onclick=()=>run(async()=>{
    const c=$("input",host).value.trim(),desc=$("#desc").value.trim();
    if(!c||!desc)throw new Error("Escribe el correlativo y describe la falla");
    const r=await buscarMat(c);
    const m=r.find(x=>x.correlativo===c.toUpperCase());
    if(!m)throw new Error("Ese correlativo no existe");
    const o=modal(`<h3>Confirmar ticket</h3><p>Se reportará la falla a IT y el material pasará a «En Mal estado».</p>${detalle(m)}
      <p class="lbl">Falla reportada</p><p class="falla">${esc(desc)}</p>
      <div class="acciones"><button class="btn ghost" id="no">Cancelar</button><button class="btn" id="si">Confirmar ticket</button></div>`);
    $("#no",o).onclick=()=>o.remove();
    $("#si",o).onclick=()=>run(async()=>{
      const id=await rpc("crear_ticket",{p_corr:m.correlativo,p_desc:desc});
      o.remove();toast(`Ticket ${id} creado`);
      go(ES_IT?"tickets":"ticket");
    });
  });
}

/* ---------- Listado de tickets (IT y Maestro) ---------- */
async function tickets(){
  await run(async()=>{
    const ts=await db(sb.from("tickets").select("*").order("fecha",{ascending:false}).limit(500));
    main.innerHTML=`<div class="bar"><h2>Listado de tickets</h2><select id="ft" class="search"><option value="Abierto">Abiertos</option><option value="Cerrado">Cerrados</option><option value="">Todos</option></select></div><div class="card tw" id="tb"></div>`;
    const pintar=()=>{
      const f=$("#ft").value,l=ts.filter(t=>!f||t.estado===f);
      $("#tb").innerHTML=l.length?`<table><tr><th>Ticket</th><th>Fecha</th><th>Material</th><th>Falla</th><th>Reportó</th><th>Estado</th><th></th></tr>${l.map(t=>`<tr><td>${esc(t.id)}</td><td>${esc(fmt(t.fecha))}</td><td>${mats([t.item])}</td><td>${esc(t.descripcion)}</td><td>${perfil(t)}</td>
        <td><span class="badge ${t.estado==="Abierto"?"b2":"b0"}">${t.estado}</span>${t.estado==="Cerrado"?`<br><small class="muted">${esc(t.cerrado_por)}, ${esc(fmt(t.fecha_cierre))}${t.cierre_nota?"<br>"+esc(t.cierre_nota):""}</small>`:""}</td>
        <td>${t.estado==="Abierto"?`<button class="btn ghost" data-c="${esc(t.id)}">Cerrar</button>`:""}</td></tr>`).join("")}</table>`
        :`<p class="muted pad">No hay tickets en esta vista.</p>`;
    };
    $("#ft").onchange=pintar;pintar();
    main.onclick=e=>{const b=e.target.closest("[data-c]");if(b)cerrarTicket(b.dataset.c)};
  });
}
function cerrarTicket(id){
  const o=modal(`<h3>Cerrar ${esc(id)}</h3>
  <label>Solución o nota de cierre<textarea id="nota" rows="3"></textarea></label>
  <label class="chk"><input type="checkbox" id="rest" checked>Devolver el material a «En Stock»</label>
  <button class="btn" id="cc">Cerrar ticket</button>`);
  $("#cc",o).onclick=()=>run(async()=>{
    await rpc("cerrar_ticket",{p_id:id,p_nota:$("#nota",o).value,p_restaurar:$("#rest",o).checked});
    o.remove();toast("Ticket cerrado");tickets();
  });
}

/* ---------- Historial ---------- */
function historial(){
  main.innerHTML=`<div class="bar"><h2>Historial de movimientos</h2><input id="q" class="search" placeholder="Filtrar por nombre o correlativo"></div><div class="card tw" id="tb"><p class="muted pad">Cargando…</p></div>`;
  let todo=[];
  const pintar=()=>{
    const q=$("#q").value.trim().toLowerCase();
    const r=!q?todo:todo.filter(v=>[v.id,v.persona,v.usuario,...v.items.flatMap(i=>[i.correlativo,i.nombre])].some(t=>String(t||"").toLowerCase().includes(q)));
    $("#tb").innerHTML=r.length?`<table><tr><th>Registro</th><th>Fecha</th><th>Tipo</th><th>Materiales</th><th>Persona</th><th>Creado por</th><th>Nota</th></tr>${r.map(v=>`<tr><td>${esc(v.id)}</td><td>${esc(fmt(v.fecha))}</td>
      <td><span class="badge ${v.tipo==="Salida"?"b1":v.tipo==="Entrada"?"b0":"b2"}">${v.tipo}</span></td><td>${mats(v.items)}</td><td>${esc(v.persona||"—")}</td><td>${perfil(v)}</td><td>${esc(v.nota)}</td></tr>`).join("")}</table>`
      :`<p class="muted pad">No hay movimientos que coincidan.</p>`;
  };
  run(async()=>{
    const [vs,ts]=await Promise.all([
      db(sb.from("vales").select("*").order("fecha",{ascending:false}).limit(300)),
      ES_IT?db(sb.from("tickets").select("*").order("fecha",{ascending:false}).limit(300)):[]]);
    todo=[...vs,...ts.map(t=>({id:t.id,fecha:t.fecha,tipo:"Ticket",items:[t.item],persona:"",nota:t.descripcion,usuario:t.usuario,rol:t.rol}))]
      .sort((a,b)=>b.fecha.localeCompare(a.fecha));
    pintar();
  });
  $("#q").oninput=debounce(pintar,150);
}

/* ---------- Video / Sonido / Instrumentos ---------- */
async function materiales(tipo){
  await run(async()=>{
    const [ms,bs]=await Promise.all([listaMat(tipo),listaBod()]);
    main.innerHTML=`<div class="bar"><h2>${TIPOS[tipo]}</h2><button class="btn" id="add">Agregar Material +</button></div><div class="card tw">`+
      (ms.length?`<table><tr><th>Correlativo</th><th>Imagen</th><th>Material</th><th>Bodegas</th><th>Estado</th><th></th></tr>${ms.map(m=>`<tr${filaMal(m)}><td><b>${esc(m.correlativo)}</b></td><td>${thumb(m)}</td><td>${esc(m.nombre)}</td><td>${chips(m)}</td><td>${badge(m.estado)}</td><td style="white-space:nowrap"><button class="btn ghost" data-e="${esc(m.correlativo)}">Editar</button><button class="btn danger" data-x="${esc(m.correlativo)}">Eliminar</button></td></tr>`).join("")}</table>`
      :`<p class="muted pad">Aún no hay materiales. Usa «Agregar Material +» para crear el primero.</p>`)+`</div>`;
    $("#add").onclick=()=>formMaterial(tipo,null,bs);
    main.onclick=e=>{
      const x=e.target.closest("[data-x]");
      if(x){const m=ms.find(m=>m.correlativo===x.dataset.x);
        confirmar("Eliminar material",`Se eliminará <strong>${esc(m.nombre)}</strong> (${esc(m.correlativo)}). Los vales y tickets que ya lo mencionan conservarán su registro.`,"Eliminar material",
          async()=>{await rpc("eliminar_material",{p_corr:m.correlativo});toast("Material eliminado");materiales(tipo)});
        return}
      const b=e.target.closest("[data-e]");if(b)formMaterial(tipo,ms.find(m=>m.correlativo===b.dataset.e),bs);
    };
  });
}
function formMaterial(tipo,m,bs){
  let img="";
  const estado=!m?"":m.estado==="Sin Bodega"
    ?`<p class="lbl">Estado</p><p>${badge(m.estado)} <small class="muted">Pasa a «En Stock» al asignarle una bodega.</small></p>`
    :ROL==="bodega"&&!LIBRES.includes(m.estado)
      ?`<p class="lbl">Estado</p><p>${badge(m.estado)} <small class="muted">Solo IT o Maestro pueden cambiarlo.</small></p>`
      :`<label>Estado<select id="s">${(ROL==="bodega"?LIBRES:E3).map(s=>`<option ${m.estado===s?"selected":""}>${s}</option>`).join("")}</select></label>`;
  const o=modal(`<h3>${m?"Editar "+esc(m.correlativo):"Nuevo material · "+TIPOS[tipo]}</h3>
  <label>Nombre<input id="n" value="${esc(m?.nombre)}"></label>
  <label>Imagen de referencia<input id="f" type="file" accept="image/*"></label>
  <img id="pv" class="pv" alt="" ${m?.imagen?`src="${esc(m.imagen)}"`:"hidden"}>
  <p class="lbl">Bodegas (puedes elegir más de una)</p>
  <div class="checks">${bs.length?bs.map(b=>`<label class="chk"><input type="checkbox" name="bd" value="${esc(b)}" ${m?.bodegas.includes(b)?"checked":""}>${esc(b)}</label>`).join(""):`<p class="muted">Aún no hay bodegas. IT o Maestro pueden crearlas.</p>`}</div>
  ${estado}
  <button class="btn" id="g">Guardar material</button>`);
  $("#f",o).onchange=async e=>{if(e.target.files[0]){img=await resize(e.target.files[0]);$("#pv",o).src=img;$("#pv",o).hidden=false}};
  $("#g",o).onclick=()=>run(async()=>{
    const bodegas=[...o.querySelectorAll("[name=bd]:checked")].map(i=>i.value);
    if(m)await rpc("editar_material",{p_corr:m.correlativo,p_nombre:$("#n",o).value,p_imagen:img||null,p_bodegas:bodegas,p_estado:$("#s",o)?.value??null});
    else await rpc("crear_material",{p_tipo:tipo,p_nombre:$("#n",o).value,p_imagen:img,p_bodegas:bodegas});
    o.remove();toast("Material guardado");materiales(tipo);
  });
}

/* ---------- Bodegas ---------- */
const selEstado=m=>{
  const ops=ROL==="bodega"?(LIBRES.includes(m.estado)?LIBRES:null):(m.estado==="Sin Bodega"?null:E3);
  return ops?`<select class="est" data-s="${esc(m.correlativo)}" aria-label="Estado de ${esc(m.correlativo)}">${ops.map(s=>`<option ${m.estado===s?"selected":""}>${s}</option>`).join("")}</select>`
    :`${badge(m.estado)}${ROL==="bodega"?` <small class="muted">Solo IT o Maestro</small>`:""}`;
};
function abrirBodega(b){
  const o=modal(`<h3>${esc(b)}</h3><p class="muted" style="margin:2px 0 0">Materiales cargados a esta bodega</p><div id="bc"><p class="muted pad">Cargando…</p></div>`,"wide");
  const pintar=()=>run(async()=>{
    const l=(await listaMat()).filter(m=>m.bodegas.includes(b));
    $("#bc",o).innerHTML=`<div class="cuenta">${E3.map((s,i)=>`<span class="badge b${i}">${s}: ${l.filter(m=>m.estado===s).length}</span>`).join("")}</div>`+
      (l.length?`<div class="tw"><table><tr><th>Correlativo</th><th>Imagen</th><th>Material</th><th>Tipo</th><th>Estado</th></tr>${l.map(m=>`<tr${filaMal(m)}><td><b>${esc(m.correlativo)}</b></td><td>${thumb(m)}</td><td>${esc(m.nombre)}</td><td>${TIPOS[m.tipo]}</td><td>${selEstado(m)}</td></tr>`).join("")}</table></div>`
      :`<p class="muted">Sin materiales asignados.</p>`);
  });
  o.addEventListener("change",e=>{const s=e.target.dataset.s;if(s)run(async()=>{
    try{await rpc("editar_material",{p_corr:s,p_estado:e.target.value});toast("Estado actualizado");bodegas()}
    finally{pintar()}
  })});
  pintar();
}
async function bodegas(){
  await run(async()=>{
    const [ms,bs]=await Promise.all([listaMat(),listaBod()]);
    main.innerHTML=`<div class="bar"><h2>Bodegas</h2>${ES_IT?`<div class="inline"><input id="nb" placeholder="Nombre de la bodega"><button class="btn" id="cb">Crear bodega +</button></div>`:""}</div>`+
    (bs.map(b=>{const l=ms.filter(m=>m.bodegas.includes(b));
      return `<section class="card bod" tabindex="0" role="button" data-o="${esc(b)}" aria-label="Ver materiales de ${esc(b)}"><div class="bar"><div><h3>${esc(b)}</h3><small class="muted">${l.length} ${l.length===1?"material":"materiales"}. Toca para ver el listado.</small></div><div>${E3.map((s,i)=>`<span class="badge b${i}">${s}: ${l.filter(m=>m.estado===s).length}</span>`).join(" ")}${ES_IT?` <button class="btn danger" data-d="${esc(b)}">Eliminar</button>`:""}</div></div></section>`}).join("")
    ||`<p class="muted">${ES_IT?"Crea tu primera bodega con el botón de arriba.":"Aún no hay bodegas. IT o Maestro pueden crearlas."}</p>`);
    if(ES_IT)$("#cb").onclick=()=>run(async()=>{await rpc("crear_bodega",{p_nombre:$("#nb").value});bodegas()});
    main.onclick=e=>{
      const d=e.target.closest("[data-d]");
      if(d){const b=d.dataset.d,n=ms.filter(m=>m.bodegas.includes(b)).length;
        confirmar("Eliminar bodega",`Se eliminará la bodega <strong>${esc(b)}</strong>. ${n?`Los ${n} materiales cargados en ella quedarán sin esta bodega, y los que no estén en otra pasarán a «Sin Bodega».`:"No tiene materiales cargados."}`,"Eliminar bodega",
          async()=>{await rpc("eliminar_bodega",{p_nombre:b});toast("Bodega eliminada");bodegas()});
        return}
      const c=e.target.closest("[data-o]");if(c)abrirBodega(c.dataset.o);
    };
    main.onkeydown=e=>{if(e.key==="Enter"&&e.target.dataset.o)abrirBodega(e.target.dataset.o)};
  });
}

/* ---------- Panel Maestro (modal en escritorio, pestaña en celular) ---------- */
const rolOpts=r=>["usuario","bodega","it"].map(x=>`<option value="${x}" ${r===x?"selected":""}>${ROLES_L[x]}</option>`).join("");
/* Pide la contraseña del Maestro antes de ejecutar la acción (texto ya escapado) */
function pedirClave(titulo,texto,boton,accion,clase="btn"){
  const o=modal(`<h3>${esc(titulo)}</h3><p>${texto}</p>
    <label>Tu contraseña de Maestro<input id="cf" type="password" autocomplete="current-password"></label>
    <div class="acciones"><button class="btn ghost" id="cn">Cancelar</button><button class="${clase}" id="cs">${esc(boton)}</button></div>`);
  const ok=()=>run(async()=>{await accion($("#cf",o).value);o.remove()});
  $("#cf",o).focus();
  $("#cn",o).onclick=()=>o.remove();
  $("#cs",o).onclick=ok;
  $("#cf",o).onkeydown=e=>{if(e.key==="Enter")ok()};
}
const filaUsuario=u=>{const m=u.rol==="maestro";return `<tr data-u="${esc(u.nombre)}"${m?" data-m":""}${u.yo?" data-yo":""}>
  <td><input class="nm" value="${esc(u.nombre)}" aria-label="Nombre de usuario"></td>
  <td><div class="pw"><input type="password" value="${esc(u.pw)}" placeholder="Nueva contraseña"><button class="ico" data-v title="Ver u ocultar">👁</button></div></td>
  <td>${m?"Maestro":`<select>${rolOpts(u.rol)}</select>`}</td>
  <td style="white-space:nowrap"><button class="btn ghost" data-sv>Guardar cambios</button>${m&&u.yo?"":`<button class="btn danger" data-rm>Eliminar</button>`}</td></tr>`};

function enlazarPanel(root,orig,recargar,alCerrar=()=>{}){
  root.addEventListener("click",e=>{
    const t=e.target,tr=t.closest("tr[data-u]");
    if(t.dataset.v!==undefined){const i=$(".pw input",tr);i.type=i.type==="password"?"text":"password"}
    else if(t.dataset.sv!==undefined){
      const n=tr.dataset.u,nuevo=$(".nm",tr).value.trim(),pw=$(".pw input",tr).value;
      const body={accion:"editar",nombre:n,nuevo_nombre:nuevo,rol:tr.querySelector("select")?.value};
      if(pw&&pw!==orig.get(n))body.pw=pw;
      const enviar=async c=>{await admin({...body,confirmacion:c});alCerrar();toast("Cambios guardados");
        if(tr.dataset.yo!==undefined&&nuevo&&nuevo!==n){toast("Tu usuario cambió: la próxima vez entra con «"+nuevo+"»");setTimeout(()=>location.reload(),1500)}else recargar()};
      if(tr.dataset.m!==undefined&&tr.dataset.yo===undefined)
        pedirClave("Modificar a otro Maestro",`Vas a cambiar la cuenta de <strong>${esc(n)}</strong>.`,"Guardar cambios",enviar);
      else run(()=>enviar());
    }
    else if(t.dataset.rm!==undefined){
      const n=tr.dataset.u,borrar=async c=>{await admin({accion:"eliminar",nombre:n,confirmacion:c});alCerrar();toast("Usuario eliminado");recargar()};
      if(tr.dataset.m!==undefined)
        pedirClave("Eliminar Maestro",`Se eliminará al Maestro <strong>${esc(n)}</strong> y ya no podrá ingresar.`,"Eliminar Maestro",borrar,"btn danger solid");
      else confirmar("Eliminar usuario",`Se eliminará el usuario <strong>${esc(n)}</strong> y ya no podrá ingresar. Sus vales y tickets se conservan en el historial.`,"Eliminar usuario",()=>borrar());
    }
    else if(t.id==="na"){
      const body={accion:"crear",nombre:$("#nn",root).value.trim(),pw:$("#np",root).value,rol:$("#nr",root).value};
      if(!body.nombre||!body.pw){toast("Escribe el usuario y la contraseña",true);return}
      const crear=async c=>{await admin({...body,confirmacion:c});alCerrar();toast("Usuario creado");recargar()};
      if(body.rol==="maestro")pedirClave("Agregar otro Maestro",`<strong>${esc(body.nombre)}</strong> tendrá el mismo control total que tú.`,"Agregar Maestro",crear);
      else run(()=>crear());
    }
  });
}

async function htmlPanel(){
  const us=await admin({accion:"listar"});
  const orig=new Map(us.map(u=>[u.nombre,u.pw]));
  const html=`<p class="muted" style="margin:2px 0 12px">Puedes cambiar el nombre, la contraseña y el rol. Agregar, modificar o eliminar a otro Maestro te pide tu contraseña.</p>
  <div class="tw"><table class="usuarios-tbl"><tr><th>Usuario</th><th>Contraseña</th><th>Rol</th><th></th></tr>${us.map(filaUsuario).join("")}
  <tr><td><input id="nn" placeholder="Nuevo usuario"></td><td><input id="np" placeholder="Contraseña (mín. 6)"></td>
  <td><select id="nr">${rolOpts("usuario")}<option value="maestro">Maestro</option></select></td><td><button class="btn" id="na">Agregar usuario</button></td></tr></table></div>`;
  return {orig,html};
}

async function panel(){
  const {orig,html}=await htmlPanel();
  const o=modal(`<h3>Usuarios y contraseñas</h3>${html}`,"wide");
  enlazarPanel(o,orig,()=>run(panel),()=>o.remove());
}

async function usuariosTab(){
  main.innerHTML=`<div class="bar"><h2>Usuarios y contraseñas</h2></div><div class="card" id="pu"><p class="muted pad">Cargando…</p></div>`;
  await run(async()=>{
    const {orig,html}=await htmlPanel();
    const host=$("#pu");
    if(!host)return;
    host.innerHTML=html;
    enlazarPanel(host,orig,usuariosTab);
  });
}

/* ---------- Navegación ---------- */
const VIEWS={vales,historial,ticket,bodegas,tickets,usuarios:usuariosTab};
function go(t){
  main.onclick=main.onchange=main.onkeydown=null;
  document.querySelectorAll("#tabs button").forEach(b=>b.classList.toggle("on",b.dataset.t===t));
  $("#seccion").textContent=$("#tabs button.on")?.textContent||(t==="usuarios"?"Usuarios":"");
  (VIEWS[t]||(()=>materiales(t)))();
}
/* Menú lateral (celular) */
const menu=abrir=>{
  const o=document.body.classList.toggle("menu-abierto",abrir);
  $("#burger").setAttribute("aria-expanded",o);$("#burger").setAttribute("aria-label",o?"Cerrar menú":"Abrir menú");
};
$("#burger").onclick=()=>menu();$("#velo").onclick=()=>menu(false);$("#cerrar-menu").onclick=()=>menu(false);
addEventListener("keydown",e=>{if(e.key==="Escape")menu(false)});
matchMedia("(min-width:901px)").addEventListener("change",()=>menu(false));
const mostrar=(v,err)=>{
  $("#vista-login").hidden=v!=="login";$("#vista-app").hidden=v!=="app";
  if(v==="login"){$("#le").textContent=err||"";$("#lu").focus()}
};
async function arrancar(){
  try{
    const {data:{session}}=await sb.auth.getSession();
    if(!session){mostrar("login");return}
    const {data:p}=await sb.from("perfiles").select("nombre,rol").eq("id",session.user.id).maybeSingle();
    if(!p){await sb.auth.signOut();mostrar("login","Tu usuario no tiene un perfil asignado. Pídele al Maestro que lo configure.");return}
    ROL=p.rol;ES_IT=ROL==="it"||ROL==="maestro";
    $("#quien").innerHTML=`${esc(p.nombre)} <small>(${ROLES_L[ROL]})</small>`;
    $("#gear").hidden=ROL!=="maestro";
    $("#gear").onclick=()=>{menu(false);if(esMovil())go("usuarios");else run(panel)};
    const TABS=[["vales","Vales"],["historial","Historial"],["ticket","Ticket"]];
    if(ROL!=="usuario")TABS.push(...Object.entries(TIPOS),["bodegas","Bodegas"]);
    if(ES_IT)TABS.push(["tickets","Listado de tickets"]);
    if(ROL==="maestro")TABS.push(["usuarios","Usuarios"]);
    $("#tabs").innerHTML=TABS.map(([k,l])=>`<button data-t="${k}">${l}</button>`).join("");
    $("#tabs").onclick=e=>{if(e.target.dataset.t){go(e.target.dataset.t);menu(false)}};
    mostrar("app");go("vales");
  }catch(e){mostrar("login","No se pudo conectar. Revisa config.js y tu conexión.")}
}
$("#fl").onsubmit=async e=>{
  e.preventDefault();$("#le").textContent="";
  const {error}=await sb.auth.signInWithPassword({email:correo($("#lu").value),password:$("#lp").value});
  if(error){$("#le").textContent="Usuario o contraseña incorrectos";return}
  $("#lp").value="";arrancar();
};
$("#salir").onclick=async e=>{e.preventDefault();await sb.auth.signOut();location.reload()};
arrancar();