// npm run phone  -> build the app and install it on the connected phone
// npm run apk    -> build V-Assist.apk to copy to any Android phone
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const env = { ...process.env };
// Capacitor needs Java 21, which Android Studio already includes.
const jbr = 'C:/Program Files/Android/Android Studio/jbr';
if (existsSync(jbr)) env.JAVA_HOME = resolve(jbr);
const sdk = env.ANDROID_HOME ?? join(env.LOCALAPPDATA ?? '', 'Android', 'Sdk');
if (existsSync(sdk)) env.ANDROID_HOME = sdk;

const run = (command, cwd = '.') => execSync(command, { cwd, env, stdio: 'inherit' });
const apk = 'android/app/build/outputs/apk/debug/app-debug.apk';
const adb = `"${join(sdk, 'platform-tools', 'adb')}"`;

try {
  run('npx vite build');
  run('npx cap sync android');
  run(process.platform === 'win32' ? '.\\gradlew.bat assembleDebug' : './gradlew assembleDebug', 'android');
  if (process.argv[2] === 'install') {
    run(`${adb} install -r ${apk}`);
    run(`${adb} shell am start -n com.vassist.app/.MainActivity`);
  } else {
    copyFileSync(apk, 'V-Assist.apk');
    console.log('\nCreated V-Assist.apk');
  }
} catch {
  console.error('\nStopped: the step above failed.');
  process.exit(1);
}
