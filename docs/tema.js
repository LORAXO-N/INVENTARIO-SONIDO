(function(){
  const d=document.documentElement;
  let t;try{t=localStorage.getItem("tema")}catch(e){}
  if(!t)t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";
  d.dataset.theme=t;
  addEventListener("DOMContentLoaded",()=>{
    const bs=document.querySelectorAll(".tema");
    const pinta=()=>{const o=d.dataset.theme==="dark";bs.forEach(b=>{b.textContent=o?"☀":"☾";b.title=o?"Cambiar a modo claro":"Cambiar a modo oscuro";b.setAttribute("aria-label",b.title)})};
    pinta();
    bs.forEach(b=>b.onclick=()=>{d.dataset.theme=d.dataset.theme==="dark"?"light":"dark";try{localStorage.setItem("tema",d.dataset.theme)}catch(e){};pinta()});
  });
})();
