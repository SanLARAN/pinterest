import { t } from '../core/i18n.js';
const $=id=>document.getElementById(id);

export function installDispatch({coop,lobby,menus,atlas,keysHost}){
  const menu=$('menu');
  function choose(hunt){
    if(coop.active){
      if(coop.isHost)coop.setMode(hunt);
      else {lobby.open();return;}
    }
    coop.preferHunt=hunt;
    menu.classList.toggle('isHunt',hunt);
    $('modeStory').setAttribute('aria-pressed',String(!hunt));
    $('modeHunt').setAttribute('aria-pressed',String(hunt));
    lobby.menuLabel();
    lobby.render();
  }
  for(const name of ['Story','Hunt']){
    $('mode'+name).onclick=$('room'+name).onclick=()=>choose(name==='Hunt');
  }
  $('swapSide').onclick=()=>coop.setMode(true,(coop.rules.rotation+1)%coop.players().length);
  $('openAtlas').onclick=()=>atlas.open();
  const panel=$('settingsPanel');
  const basic=panel.querySelector('.settings-basic');
  const tabs=panel.querySelectorAll('[data-tab]');
  const fields={
    video:['sQuality','btnGraphicsAdvanced'],
    controls:['sMouse','sInvert'],
    audio:['sVolume','sMusic','sMic','sMicSens','btnMicCal','sEcho','sAudioBuf','sAudioBufNote'],
    game:['sLang','sRadar','sScares']
  };
  for(const [name,ids] of Object.entries(fields)){
    for(const id of ids){
      const el=$(id);
      (el.closest('label')||el).dataset.page=name;
    }
  }
  const diagnostics=document.createElement('div');
  diagnostics.className='video-readout';
  diagnostics.dataset.page='video';
  diagnostics.innerHTML='<p data-i18n="huntVideoHelp"></p><dl class="gx-stats"></dl>';
  $('btnGraphicsAdvanced').before(diagnostics);
  function refreshVideo(){
    if(!panel.classList.contains('show')||menus.graphics.opened||diagnostics.classList.contains('off-page'))return;
    menus.graphics.updateStats();
    diagnostics.firstChild.textContent=t('huntVideoHelp');
    diagnostics.lastChild.innerHTML=menus.graphics.root.querySelector('.gx-stats').innerHTML;
  }
  new MutationObserver(refreshVideo).observe(panel,{attributes:true,attributeFilter:['class']});
  $('sQuality').addEventListener('change',()=>requestAnimationFrame(refreshVideo));
  basic.append(keysHost);
  keysHost.dataset.page='controls';
  for(const el of basic.querySelectorAll('input[type=range]')){
    const num=document.createElement('output');
    el.before(num);
    const sync=()=>{num.value=el.id==='sMouse'?Number(el.value).toFixed(2):Math.round(el.value*100)+'%';};
    el.addEventListener('input',sync);
    el.addEventListener('refresh',sync);
  }
  function page(tab){
    if(menus.graphics.opened)menus.graphics.close(false);
    for(const b of tabs)b.setAttribute('aria-pressed',String(b===tab));
    for(const el of basic.children)el.classList.toggle('off-page',(el.dataset.page||'game')!==tab.dataset.tab);
    basic.scrollTop=0;
    refreshVideo();
    for(const r of basic.querySelectorAll('input[type=range]'))r.dispatchEvent(new Event('refresh'));
    $('modeRail').setAttribute('aria-label',t('modeLabel'));
  }
  for(const b of tabs)b.onclick=()=>page(b);
  page(tabs[0]);
  for(const id of ['btnSettings','btnSettingsP'])$(id).addEventListener('click',()=>page(panel.querySelector('[data-tab][aria-pressed=true]')));
}
