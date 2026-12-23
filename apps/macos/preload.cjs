const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("vm", {
  load: () => ipcRenderer.invoke("load"),
  save: (s) => ipcRenderer.invoke("save", s),
  open: (url) => ipcRenderer.invoke("open", url),
  identity: (provider, nonce) =>
    ipcRenderer.invoke("identity", provider, nonce),
  account: (id) => ipcRenderer.invoke("account", id),
  providers: () => ipcRenderer.invoke("providers"),
  endpoint: () => ipcRenderer.invoke("endpoint"),
  changed: (fn) => {
    const listener = () => fn();
    ipcRenderer.on("changed", listener);
    return () => ipcRenderer.off("changed", listener);
  },
  request: (url, opts) => ipcRenderer.invoke("request", url, opts),
});
