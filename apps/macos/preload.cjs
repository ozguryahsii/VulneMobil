const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("vm", {
  load: () => ipcRenderer.invoke("load"),
  save: (s) => ipcRenderer.invoke("save", s),
  open: (url) => ipcRenderer.invoke("open", url),
  identity: (provider, nonce) =>
    ipcRenderer.invoke("identity", provider, nonce),
  request: (url, opts) => ipcRenderer.invoke("request", url, opts),
});
