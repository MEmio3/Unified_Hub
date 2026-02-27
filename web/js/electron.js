/* ═══════════════════════════════════════════════════════════════════
   ELECTRON CHROME — titlebar IPC
   navigator.userAgent always contains "Electron" inside Electron.
   Stamps body.is-electron so the CSS bar becomes visible.
═══════════════════════════════════════════════════════════════════ */
(function(){
  if(navigator.userAgent.indexOf('Electron')===-1) return;
  function init(){
    document.body.classList.add('is-electron');
    function w(id,fn){
      var el=document.getElementById(id);
      if(!el) return;
      el.addEventListener('click',function(e){
        e.preventDefault(); e.stopPropagation();
        if(window.electronAPI && window.electronAPI[fn]) window.electronAPI[fn]();
      });
    }
    w('ec-min',   'minimize');
    w('ec-max',   'maximize');
    w('ec-close', 'closeApp');
  }
  document.body ? init() : document.addEventListener('DOMContentLoaded', init, {once:true});
})();
