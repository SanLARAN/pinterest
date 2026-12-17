// 3.1d: the launcher window's bridge (launcher.html / src/launcher/launcher.js), and nothing else.
// Sandboxed, isolated, no Node: it can ask for the update state, press ИГРАТЬ, change its settings, open a few
// known places, and move its own window; (3.1k) see where the game is installed, fetch the game again, and start
// the uninstaller. main.cjs answers only when the call comes from the launcher.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hushLauncher', {
  state: () => ipcRenderer.invoke('hush:ln:state'),
  onState: (fn) => {
    const h = (_e, s) => { try { fn(s); } catch { /* the page is going away */ } };
    ipcRenderer.on('hush:ln:state', h);
    return () => ipcRenderer.removeListener('hush:ln:state', h);
  },
  play: (force) => ipcRenderer.invoke('hush:ln:play', !!force),
  friends: () => ipcRenderer.invoke('hush:ln:friends'),
  retry: () => ipcRenderer.invoke('hush:ln:retry'),
  applyShell: () => ipcRenderer.invoke('hush:ln:shell'),
  prefs: () => ipcRenderer.invoke('hush:ln:prefs'),
  logify: (action) => ipcRenderer.invoke('hush:ln:logify', action),
  library: (action, id) => ipcRenderer.invoke('hush:ln:library', action, id),
  store: (action, id) => ipcRenderer.invoke('hush:ln:store', action, id),
  onStore: (fn) => {
    const h = (_event, state) => { try { fn(state); } catch { /* closing */ } };
    ipcRenderer.on('hush:ln:store', h);
    return () => ipcRenderer.removeListener('hush:ln:store', h);
  },
  setPref: (key, value) => ipcRenderer.invoke('hush:ln:pref', key, value),
  open: (what) => ipcRenderer.invoke('hush:ln:open', what),
  win: (action) => ipcRenderer.invoke('hush:ln:win', action),
  // (3.1k) where it is installed and what it can do there; fetch the game again; hand over to the uninstaller
  info: () => ipcRenderer.invoke('hush:ln:info'),
  repair: () => ipcRenderer.invoke('hush:ln:repair'),
  uninstall: () => ipcRenderer.invoke('hush:ln:uninstall'),
});
