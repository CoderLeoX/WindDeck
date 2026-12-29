import { isAbsolute } from 'node:path'
import { logFilenamePreview,logTimestampPreview,defaultTimestampFormat } from './dailySessionLog'
import { normalizeSerialRecordingSettings, type SerialRecordingSettings } from './serialRecording'

type SavedProfile={id?:string,type?:string,isBuiltin?:boolean,isTemplate?:boolean,options?:{recording?:unknown}}
type ProfileStore={store:{profiles?:unknown},save():Promise<void>}
function findProfile (config:ProfileStore, identity:SavedProfile):SavedProfile|undefined {
    if(!config?.store||!identity?.id||!['serial','ssh'].includes(identity.type??'')||identity.isBuiltin||identity.isTemplate)return
    const profiles=config.store.profiles
    if(!Array.isArray(profiles))return
    const matching=profiles.filter(p=>p&&p.id===identity.id)
    const profile=matching.length===1?matching[0]:undefined
    if(profile&&profile.type===identity.type&&!profile.isBuiltin&&!profile.isTemplate)return profile
    return
}
export function canSaveProfileRecordingSettings (config:ProfileStore,identity:SavedProfile):boolean {
    return !!findProfile(config,identity)
}
/** Explicitly save only ordinary logging options in an existing saved profile.
 * No credential data is read/copied; temporary connections are not persisted.
 * The independent health sidecar setting is never changed by this action. */
export async function saveProfileRecordingSettings (config:ProfileStore,identity:SavedProfile,settings:Partial<SerialRecordingSettings>):Promise<string|null> {
    const profile=findProfile(config,identity)
    if(!profile)return 'This is not a unique saved profile. Save it as a profile first.'
    const normalized=normalizeSerialRecordingSettings(settings)
    if(normalized.autoStart&&!isAbsolute(normalized.directory.trim()))return 'Choose an absolute log directory before enabling automatic recording.'
    const filePreview=logFilenamePreview(normalized.filenamePattern)
    if(filePreview.startsWith('Invalid: '))return filePreview
    const timestampPreview=logTimestampPreview(normalized.timestampFormat??defaultTimestampFormat)
    if(normalized.timestampText&&timestampPreview.startsWith('Invalid: '))return timestampPreview
    if(profile.options!==undefined&&(!profile.options||typeof profile.options!=='object'||Array.isArray(profile.options)))return 'The saved profile has invalid options. Edit the profile first.'
    profile.options??={}
    const previous=profile.options.recording
    if(previous!==undefined&&(!previous||typeof previous!=='object'||Array.isArray(previous)))return 'The saved profile has invalid recording settings. Edit the profile first.'
    const update={
        ...previous as object,
        directory:normalized.directory,filenamePattern:normalized.filenamePattern,
        timestampText:normalized.timestampText,timestampFormat:normalized.timestampFormat??defaultTimestampFormat,autoStart:normalized.autoStart,maxFileSizeMiB:normalized.maxFileSizeMiB,maxTextFileSizeMiB:normalized.maxTextFileSizeMiB,
        ...(profile.type==='serial'?{recordProtocolRx:normalized.recordProtocolRx}:{}),
    }
    profile.options.recording=update
    try{await config.save();return null}catch{
        // Do not overwrite a subsequent config edit.
        if(profile.options.recording===update)profile.options.recording=previous
        return 'Could not save logging settings. Reopen the profile to verify its saved settings.'
    }
}
