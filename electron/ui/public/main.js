const { app, BrowserWindow, protocol, ipcMain, safeStorage } = require('electron')
const log = require('electron-log');
const Store = require("electron-store")
const storage = new Store();

log.transports.file.resolvePath = () => path.join(__dirname, '/logsmain.log');
log.transports.file.level = "info";

exports.log = (entry) => log.info(entry)

const crypto = require('crypto')
const path = require('path')
const { fileURLToPath, pathToFileURL } = require('url');
const prodIndexPath = path.resolve(__dirname, '../build/index.html');
const { createAISettings } = require('./ai-settings');
require('dotenv').config()

const axios = require('axios').default;
const isDev = require('electron-is-dev')
const { startBackend, stopBackendBeforeQuit } = require('./backend-process');

// Python server parameters
const PY_HOST = "127.0.0.1";
const PY_PORT = 50011;
const UI_PORT = 3000;
const PY_LOG_LEVEL = "info";
let uiReady = false

const serverURL = `http://localhost:${PY_PORT}`
const uiURL = `http://localhost:${UI_PORT}`

require('@electron/remote/main').initialize()

// custom log function to make sure we log everything to console and file
function _log (message) {
  log.info(message);
  console.log(message);
}

function getWindowSettings () {
  const default_bounds = [800, 600]

  const size = storage.get('win-size');

  if (size) return size;
  else {
    storage.set("win-size", default_bounds);
    return default_bounds;
  }
}

function saveBounds (bounds) {
  storage.set("win-size", bounds)
}


function createWindow() {
  
  const bounds = getWindowSettings();
  _log('bounds:',bounds)

  // Create the browser window.
  const win = new BrowserWindow({
    width: bounds[0],
    height: bounds[1],
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      enableRemoteModule: true,
      webSecurity: true,
    }
  })
  if (isDev) {
    win.webContents.openDevTools()
  } 
  var handleRedirect = (e, url) => {
    if(url != win.webContents.getURL()) {
      e.preventDefault()
      require('electron').shell.openExternal(url)
    }
  }
  win.webContents.on('will-navigate', handleRedirect)
  win.webContents.on('new-window', handleRedirect)
  _log("storing user preferences in: ",app.getPath('userData'));

  // save size of window when resized
  win.on("resized", () => saveBounds(win.getSize()));

  win.loadURL(
    isDev
      ? 'http://localhost:3000'
      : pathToFileURL(prodIndexPath).href
  )

  return win
}

app.whenReady().then(() => {
    const apiToken = isDev ? (process.env.PARETO_API_TOKEN || '').trim() : crypto.randomBytes(32).toString('hex');
    const isSameLocalPath = (a, b) => {
      const resolvedA = path.resolve(a);
      const resolvedB = path.resolve(b);
      return process.platform === 'win32'
        ? resolvedA.toLowerCase() === resolvedB.toLowerCase()
        : resolvedA === resolvedB;
    };
    const isTrustedFrame = event => {
      const frame = event.senderFrame;
      const win = BrowserWindow.fromWebContents(event.sender);
      try {
        const url = new URL(frame.url);
        return Boolean(win && frame === event.sender.mainFrame && (isDev
          ? url.origin === uiURL
          : url.protocol === 'file:' && isSameLocalPath(fileURLToPath(url), prodIndexPath)));
      } catch {
        return false;
      }
    };
    ipcMain.handle('pareto-api-token', event => (isTrustedFrame(event) ? apiToken : ''));
    const aiSettings = createAISettings({storage, safeStorage, request: async (method, data) => {
      try {
        const response = await axios({
          method,
          data,
          url: `http://${PY_HOST}:${PY_PORT}/ai_settings`,
          timeout: 10000,
          ...(apiToken ? { headers: { 'X-Pareto-Token': apiToken } } : {}),
        });
        return response.data;
      } catch (error) {
        const detail = error.response?.data?.detail;
        const failure = new Error(typeof detail === 'string' ? detail : 'Unable to reach AI settings. Check that the app backend is running.');
        failure.retryable = !error.response;
        throw failure;
      }
    }});
    for (const operation of ['get', 'save', 'reset']) {
      ipcMain.handle(`ai-settings:${operation}`, async (event, input) => {
        if (!isTrustedFrame(event)) return {ok: false, error: 'Settings are only available from the app window.'};
        try {
          return {ok: true, settings: await aiSettings(operation, input)};
        } catch (error) {
          return {ok: false, error: error.message || 'Unable to update AI settings.', retryable: error.retryable === true};
        }
      });
    }
    // Entry point
    if (isDev) {
      createWindow();
    } else {
      let win = createWindow();
      _log('starting server')
      const backend = startBackend(path.join(__dirname, '../py_dist/main/main'), {
        log: _log,
        env: { ...process.env, PARETO_API_TOKEN: apiToken },
      });
      const serverProcess = backend.child;
      stopBackendBeforeQuit(app, backend, _log);

      // let uiProcess = startUI()
      let noTrials = 0
      // Start Window 
      var startUp = (url, appName, spawnedProcess, successFn=null, maxTrials=25) => {
          
          axios.get(url, apiToken ? { headers: { 'X-Pareto-Token': apiToken } } : undefined).then(() => {
              _log(`${appName} is ready at ${url}!`)
          })
          .catch(async () => {
              _log(`Waiting to be able to connect ${appName} at ${url}...`)
              await new Promise(resolve => setTimeout(resolve, 10000))
              noTrials += 1
              if (noTrials < maxTrials) {
                  startUp(url, appName, spawnedProcess, successFn, maxTrials)
              }
              else {
                  _log(`Exceeded maximum trials to connect to ${appName}`)
                  // spawnedProcess.kill('SIGINT')
                  // win.close()
              }
          });
      };
      startUp(serverURL, 'FastAPI Server', serverProcess)
    }

    
    

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })


})

// For windows & linux platforms
app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
})
