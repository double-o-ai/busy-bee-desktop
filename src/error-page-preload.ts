/**
 * All the error page (error-page.ts) can do: ask to try again. main.ts acts
 * only on messages from the error page itself.
 */
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('errorPage', {
  retry: () => ipcRenderer.send('error-page:retry'),
  onState: (listener: (state: unknown) => void) => {
    ipcRenderer.on('error-page:state', (_event, state: unknown) => listener(state))
  },
})
