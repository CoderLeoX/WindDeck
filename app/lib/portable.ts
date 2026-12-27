import * as electron from 'electron'
import { desktopAppName } from '../../tabby-core/src/api/applicationIdentity'
import { independentDataPath, ensureIndependentDataPath } from './desktopIdentity'

// Configure identity before config import, window/session construction and the single-instance lock.
const app = electron.app
if (!app.isPackaged) { require('dotenv/config') } // development only
app.setName(desktopAppName)
const directory = independentDataPath(app.getPath('appData'), app.getPath('exe'))
ensureIndependentDataPath(directory)
app.setPath('userData', directory)
app.setPath('sessionData', directory)
// Keep the historical internal variable available to plugins, but never inherit an old override.
process.env.WINDDECK_CONFIG_DIRECTORY = directory
process.env.TABBY_CONFIG_DIRECTORY = directory
if (app.isPackaged) {
    for (const name of ['TABBY_DEV', 'TABBY_FORCE_ANGULAR_PROD', 'TABBY_PLUGINS', 'NODE_PATH', 'RUST_TARGET_TRIPLE', 'PORTABLE_EXECUTABLE_FILE']) {
        delete process.env[name]
    }
}
console.log('Independent application data: ' + directory)
