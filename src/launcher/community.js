import { t } from '../core/i18n.js';
import { readFriends } from './friends.js';

const $ = id => document.getElementById(id);
const words = {online:'lnInMenu',playing:'lnInMatch',lobby:'lnInLobby',offline:'lnAway'};
let owner, revision = 0, roster;

function render() {
  const { friends, state, requests, invites } = roster;
  $('refreshFriends').hidden = !owner;
  $('friendsHint').textContent = t(!owner ? 'lnCloudFriends' : {
    loading:'lnBusyFriends', mismatch:'lnDifferent', offline:'lnOfflineFriends',
    online:'lnNewFriend', guest:'lnMissingGame'
  }[state]);
  $('friendsHint').hidden = friends.length > 0;
  $('inbox').hidden = !(requests || invites);
  $('inbox').textContent = t('lnInbox').replace('{r}',requests).replace('{i}',invites);
  $('friends').querySelector('span').textContent = t(state==='online'&&!friends.length ? 'lnAddFriend':'lnOpenFriends');
  const list=$('friendRows');
  const top=list.scrollTop;
  list.replaceChildren();
  for (const f of friends) {
    const row=document.createElement('button');
    const badge=document.createElement('span');
    const name=document.createElement('strong');
    const status=document.createElement('small');
    badge.className='initial '+f.state;
    badge.textContent=Array.from(f.name || f.handle || '?')[0].toUpperCase();
    name.textContent=f.name || f.handle;
    status.textContent=t(words[f.state]);
    row.append(badge,name,status);
    row.onclick=()=>{
      $('friendTitle').textContent=name.textContent;
      $('friendMeta').textContent=[f.handle && '@'+f.handle,status.textContent].filter(Boolean).join(' · ');
      $('friendSheet').showModal();
    };
    list.append(row);
  }
  list.scrollTop=top;
}

async function refresh(clear=false) {
  const id=++revision;
  if (clear || !roster) {
    $('friendSheet').close();
    roster={friends:[],state:'loading',requests:0,invites:0};
    render();
  }
  const result=await readFriends(owner);
  if (revision !== id) return;
  roster=result;
  render();
}

export function updateFriends(id) {
  if (owner!==id || !roster) {
    owner=id;
    void refresh(true);
  } else render();
}

$('refreshFriends').onclick=()=>refresh();
document.addEventListener('visibilitychange',()=>{
  if (!document.hidden && owner) void refresh(true);
});
window.addEventListener('storage',e=>{
  if (owner && (!e.key || e.key==='hush.active-account.v1' || e.key.endsWith('-auth-token'))) void refresh(true);
});
setInterval(()=>{ if (!document.hidden && owner) void refresh(); },60000);
