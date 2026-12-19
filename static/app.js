const $=(s,r=document)=>r.querySelector(s), main=$("#main");
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const ESTADOS=["En Stock","En Préstamo","En Mal estado","Sin Bodega"], E3=ESTADOS.slice(0,3), LIBRES=["En Stock","En Préstamo"];
const TIPOS={video:"Video",sonido:"Sonido",instrumento:"Instrumentos"};
const ROLES_L={usuario:"Usuario",bodega:"Bodega",it:"IT",maestro:"Maestro"};
const ES_IT=ROL==="it"||ROL==="maestro";
const api=async(url,method="GET",body)=>{
  const r=await fetch(url,{method,headers:{"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
  if(r.status===401)location="/login";
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(j.error||"Ocurrió un error");
  return j;
};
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
    const r=await api("/api/buscar?q="+encodeURIComponent(q));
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
    const v=await api("/api/vales","POST",{items,tipo:$("#tipo").value,persona:$("#persona").value,nota:$("#nota").value});
    toast(`Vale ${v.id} registrado`);vales();
  });
}

/* ---------- Ticket ---------- */
function ticket(){
  main.innerHTML=`<section class="card"><h2>Nuevo ticket</h2>
  <p class="lbl">Correlativo del material con falla</p><div id="mats"></div>
  <label>Descripción de la falla<textarea id="desc" rows="4"></textarea></label>
  <button class="btn" id="enviar">Enviar ticket</button></section>`;
  const host=$("#mats");campoMaterial(host,false);
  $("#enviar").onclick=()=>run(async()=>{
    const c=$("input",host).value.trim(),desc=$("#desc").value.trim();
    if(!c||!desc)throw new Error("Escribe el correlativo y describe la falla");
    const r=await api("/api/buscar?q="+encodeURIComponent(c));
    const m=r.find(x=>x.correlativo===c.toUpperCase());
    if(!m)throw new Error("Ese correlativo no existe");
    const o=modal(`<h3>Confirmar ticket</h3><p>Se reportará la falla a IT y el material pasará a «En Mal estado».</p>${detalle(m)}
      <p class="lbl">Falla reportada</p><p class="falla">${esc(desc)}</p>
      <div class="acciones"><button class="btn ghost" id="no">Cancelar</button><button class="btn" id="si">Confirmar ticket</button></div>`);
    $("#no",o).onclick=()=>o.remove();
    $("#si",o).onclick=()=>run(async()=>{
      const t=await api("/api/tickets","POST",{correlativo:m.correlativo,descripcion:desc});
      o.remove();toast(`Ticket ${t.id} creado`);
      go(ES_IT?"tickets":"ticket");
    });
  });
}

/* ---------- Listado de tickets ---------- */
async function tickets(){
  await run(async()=>{
    const ts=await api("/api/tickets");
    main.innerHTML=`<div class="bar"><h2>Listado de tickets</h2><select id="ft" class="search"><option value="Abierto">Abiertos</option><option value="Cerrado">Cerrados</option><option value="">Todos</option></select></div><div class="card tw" id="tb"></div>`;
    const pintar=()=>{
      const f=$("#ft").value,l=ts.filter(t=>!f||t.estado===f);
      $("#tb").innerHTML=l.length?`<table><tr><th>Ticket</th><th>Fecha</th><th>Material</th><th>Falla</th><th>Reportó</th><th>Estado</th><th></th></tr>${l.map(t=>`<tr><td>${esc(t.id)}</td><td>${esc(t.fecha.slice(0,16))}</td><td>${mats([t.item])}</td><td>${esc(t.descripcion)}</td><td>${perfil(t)}</td>
        <td><span class="badge ${t.estado==="Abierto"?"b2":"b0"}">${t.estado}</span>${t.estado==="Cerrado"?`<br><small class="muted">${esc(t.cerrado_por)}, ${esc(t.fecha_cierre.slice(0,16))}${t.cierre_nota?"<br>"+esc(t.cierre_nota):""}</small>`:""}</td>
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
    await api(`/api/tickets/${encodeURIComponent(id)}/cerrar`,"PUT",{nota:$("#nota",o).value,restaurar:$("#rest",o).checked});
    o.remove();toast("Ticket cerrado");tickets();
  });
}

/* ---------- Historial ---------- */
function historial(){
  main.innerHTML=`<div class="bar"><h2>Historial de movimientos</h2><input id="q" class="search" placeholder="Filtrar por nombre o correlativo"></div><div class="card tw" id="tb"></div>`;
  const cargar=()=>run(async()=>{
    const r=await api("/api/historial?q="+encodeURIComponent($("#q").value));
    $("#tb").innerHTML=r.length?`<table><tr><th>Registro</th><th>Fecha</th><th>Tipo</th><th>Materiales</th><th>Persona</th><th>Creado por</th><th>Nota</th></tr>${r.map(v=>`<tr><td>${esc(v.id)}</td><td>${esc(v.fecha.slice(0,16))}</td>
      <td><span class="badge ${v.tipo==="Salida"?"b1":v.tipo==="Entrada"?"b0":"b2"}">${v.tipo}</span></td><td>${mats(v.items)}</td><td>${esc(v.persona||"—")}</td><td>${perfil(v)}</td><td>${esc(v.nota)}</td></tr>`).join("")}</table>`
      :`<p class="muted pad">No hay movimientos que coincidan.</p>`;
  });
  $("#q").oninput=debounce(cargar);cargar();
}

/* ---------- Video / Sonido / Instrumentos ---------- */
async function materiales(tipo){
  await run(async()=>{
    const [ms,bs]=await Promise.all([api("/api/materiales?tipo="+tipo),api("/api/bodegas")]);
    main.innerHTML=`<div class="bar"><h2>${TIPOS[tipo]}</h2><button class="btn" id="add">Agregar Material +</button></div><div class="card tw">`+
      (ms.length?`<table><tr><th>Correlativo</th><th>Imagen</th><th>Material</th><th>Bodegas</th><th>Estado</th><th></th></tr>${ms.map(m=>`<tr${filaMal(m)}><td><b>${esc(m.correlativo)}</b></td><td>${thumb(m)}</td><td>${esc(m.nombre)}</td><td>${chips(m)}</td><td>${badge(m.estado)}</td><td style="white-space:nowrap"><button class="btn ghost" data-e="${esc(m.correlativo)}">Editar</button><button class="btn danger" data-x="${esc(m.correlativo)}">Eliminar</button></td></tr>`).join("")}</table>`
      :`<p class="muted pad">Aún no hay materiales. Usa «Agregar Material +» para crear el primero.</p>`)+`</div>`;
    $("#add").onclick=()=>formMaterial(tipo,null,bs);
    main.onclick=e=>{
      const x=e.target.closest("[data-x]");
      if(x){const m=ms.find(m=>m.correlativo===x.dataset.x);
        confirmar("Eliminar material",`Se eliminará <strong>${esc(m.nombre)}</strong> (${esc(m.correlativo)}). Los vales y tickets que ya lo mencionan conservarán su registro.`,"Eliminar material",
          async()=>{await api("/api/materiales/"+encodeURIComponent(m.correlativo),"DELETE");toast("Material eliminado");materiales(tipo)});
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
    const body={nombre:$("#n",o).value,imagen:img,tipo,bodegas:[...o.querySelectorAll("[name=bd]:checked")].map(i=>i.value)};
    if(m){if($("#s",o))body.estado=$("#s",o).value;await api("/api/materiales/"+encodeURIComponent(m.correlativo),"PUT",body)}
    else await api("/api/materiales","POST",body);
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
    const l=(await api("/api/materiales")).filter(m=>m.bodegas.includes(b));
    $("#bc",o).innerHTML=`<div class="cuenta">${E3.map((s,i)=>`<span class="badge b${i}">${s}: ${l.filter(m=>m.estado===s).length}</span>`).join("")}</div>`+
      (l.length?`<div class="tw"><table><tr><th>Correlativo</th><th>Imagen</th><th>Material</th><th>Tipo</th><th>Estado</th></tr>${l.map(m=>`<tr${filaMal(m)}><td><b>${esc(m.correlativo)}</b></td><td>${thumb(m)}</td><td>${esc(m.nombre)}</td><td>${TIPOS[m.tipo]}</td><td>${selEstado(m)}</td></tr>`).join("")}</table></div>`
      :`<p class="muted">Sin materiales asignados.</p>`);
  });
  o.addEventListener("change",e=>{const s=e.target.dataset.s;if(s)run(async()=>{
    try{await api("/api/materiales/"+encodeURIComponent(s),"PUT",{estado:e.target.value});toast("Estado actualizado");bodegas()}
    catch(x){throw x}finally{pintar()}
  })});
  pintar();
}
async function bodegas(){
  await run(async()=>{
    const [ms,bs]=await Promise.all([api("/api/materiales"),api("/api/bodegas")]);
    main.innerHTML=`<div class="bar"><h2>Bodegas</h2>${ES_IT?`<div class="inline"><input id="nb" placeholder="Nombre de la bodega"><button class="btn" id="cb">Crear bodega +</button></div>`:""}</div>`+
    (bs.map(b=>{const l=ms.filter(m=>m.bodegas.includes(b));
      return `<section class="card bod" tabindex="0" role="button" data-o="${esc(b)}" aria-label="Ver materiales de ${esc(b)}"><div class="bar"><div><h3>${esc(b)}</h3><small class="muted">${l.length} ${l.length===1?"material":"materiales"}. Toca para ver el listado.</small></div><div>${E3.map((s,i)=>`<span class="badge b${i}">${s}: ${l.filter(m=>m.estado===s).length}</span>`).join(" ")}${ES_IT?` <button class="btn danger" data-d="${esc(b)}">Eliminar</button>`:""}</div></div></section>`}).join("")
    ||`<p class="muted">${ES_IT?"Crea tu primera bodega con el botón de arriba.":"Aún no hay bodegas. IT o Maestro pueden crearlas."}</p>`);
    if(ES_IT)$("#cb").onclick=()=>run(async()=>{await api("/api/bodegas","POST",{nombre:$("#nb").value});bodegas()});
    main.onclick=e=>{
      const d=e.target.closest("[data-d]");
      if(d){const b=d.dataset.d,n=ms.filter(m=>m.bodegas.includes(b)).length;
        confirmar("Eliminar bodega",`Se eliminará la bodega <strong>${esc(b)}</strong>. ${n?`Los ${n} materiales cargados en ella quedarán sin esta bodega, y los que no estén en otra pasarán a «Sin Bodega».`:"No tiene materiales cargados."}`,"Eliminar bodega",
          async()=>{await api("/api/bodegas/"+encodeURIComponent(b),"DELETE");toast("Bodega eliminada");bodegas()});
        return}
      const c=e.target.closest("[data-o]");if(c)abrirBodega(c.dataset.o);
    };
    main.onkeydown=e=>{if(e.key==="Enter"&&e.target.dataset.o)abrirBodega(e.target.dataset.o)};
  });
}

/* ---------- Panel Maestro ---------- */
const rolOpts=r=>["usuario","bodega","it"].map(x=>`<option value="${x}" ${r===x?"selected":""}>${ROLES_L[x]}</option>`).join("");
const filaUsuario=u=>{const m=u.rol==="maestro";return `<tr data-u="${esc(u.nombre)}"><td>${esc(u.nombre)}</td>
  <td><div class="pw"><input type="password" value="${esc(u.pw)}"><button class="ico" data-v title="Ver u ocultar">👁</button></div></td>
  <td>${m?"Maestro":`<select>${rolOpts(u.rol)}</select>`}</td>
  <td style="white-space:nowrap"><button class="btn ghost" data-sv>Guardar cambios</button>${m?"":`<button class="btn danger" data-rm>Eliminar</button>`}</td></tr>`};
async function panel(){
  const us=await api("/api/usuarios");
  const o=modal(`<h3>Usuarios y contraseñas</h3><div class="tw"><table><tr><th>Usuario</th><th>Contraseña</th><th>Rol</th><th></th></tr>${us.map(filaUsuario).join("")}
  <tr><td><input id="nn" placeholder="Nuevo usuario"></td><td><input id="np" placeholder="Contraseña"></td>
  <td><select id="nr">${rolOpts("usuario")}</select></td><td><button class="btn" id="na">Agregar usuario</button></td></tr></table></div>`,"wide");
  o.addEventListener("click",e=>{
    const t=e.target,tr=t.closest("tr[data-u]");
    if(t.dataset.v!==undefined){const i=tr.querySelector("input");i.type=i.type==="password"?"text":"password"}
    else if(t.dataset.sv!==undefined)run(async()=>{await api("/api/usuarios/"+encodeURIComponent(tr.dataset.u),"PUT",{pw:tr.querySelector("input").value,rol:tr.querySelector("select")?.value});toast("Cambios guardados")});
    else if(t.dataset.rm!==undefined){const n=tr.dataset.u;
      confirmar("Eliminar usuario",`Se eliminará el usuario <strong>${esc(n)}</strong> y ya no podrá ingresar. Sus vales y tickets se conservan en el historial.`,"Eliminar usuario",
        async()=>{await api("/api/usuarios/"+encodeURIComponent(n),"DELETE");o.remove();toast("Usuario eliminado");panel()})}
    else if(t.id==="na")run(async()=>{await api("/api/usuarios","POST",{nombre:$("#nn",o).value,pw:$("#np",o).value,rol:$("#nr",o).value});o.remove();toast("Usuario creado");panel()});
  });
}
if($("#gear"))$("#gear").onclick=()=>run(panel);

/* ---------- Navegación ---------- */
const TABS=[["vales","Vales"],["historial","Historial"],["ticket","Ticket"]];
if(ROL!=="usuario")TABS.push(...Object.entries(TIPOS),["bodegas","Bodegas"]);
if(ES_IT)TABS.push(["tickets","Listado de tickets"]);
const VIEWS={vales,historial,ticket,bodegas,tickets};

const drawer=$("#drawer"),backdrop=$("#drawer-backdrop"),menuBtn=$("#menu-btn"),drawerClose=$("#drawer-close");
function setDrawer(open){
  if(!drawer||!backdrop)return;
  drawer.classList.toggle("open",open);
  drawer.setAttribute("aria-hidden",String(!open));
  backdrop.hidden=!open;
  if(menuBtn)menuBtn.setAttribute("aria-expanded",String(open));
}
if(menuBtn)menuBtn.onclick=()=>setDrawer(!drawer?.classList.contains("open"));
if(drawerClose)drawerClose.onclick=()=>setDrawer(false);
if(backdrop)backdrop.onclick=()=>setDrawer(false);
addEventListener("keydown",e=>{if(e.key==="Escape"&&drawer?.classList.contains("open"))setDrawer(false)});

function go(t){
  main.onclick=main.onchange=main.onkeydown=null;
  document.querySelectorAll("#tabs button, #drawer-tabs button").forEach(b=>b.classList.toggle("on",b.dataset.t===t));
  setDrawer(false);
  (VIEWS[t]||(()=>materiales(t)))();
}
const tabBtnsHtml=TABS.map(([k,l])=>`<button type="button" data-t="${k}">${l}</button>`).join("");
$("#tabs").innerHTML=tabBtnsHtml;
if($("#drawer-tabs"))$("#drawer-tabs").innerHTML=tabBtnsHtml;
const onTabClick=e=>{const b=e.target.closest("button[data-t]");if(b)go(b.dataset.t)};
$("#tabs").onclick=onTabClick;
if($("#drawer-tabs"))$("#drawer-tabs").onclick=onTabClick;
go("vales");
