// Desktop entry. Compiled only into the private, offline Windows playtest build.
const { app, BrowserWindow, session, Menu } = require('electron');
const path = require('node:path') as typeof import('node:path');
const fs = require('node:fs') as typeof import('node:fs');
const checking = process.argv.includes('--voyage-check');
if(checking){
  const folder=path.resolve(__dirname,'../../../probe-profile');
  fs.mkdirSync(folder,{recursive:true});app.setPath('userData',folder);
}
app.on('window-all-closed',()=>app.quit());
app.whenReady().then(async()=>{
  Menu.setApplicationMenu(null);
  const profile=session.defaultSession;
  profile.setPermissionRequestHandler((_a:unknown,_b:unknown,callback:(yes:boolean)=>void)=>callback(false));
  profile.on('will-download',(e:Event)=>e.preventDefault());
  profile.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},
    (_data:unknown,done:(args:{cancel:boolean})=>void)=>done({cancel:true}));
  const win=new BrowserWindow({
    width:1440,height:810,minWidth:960,minHeight:540,useContentSize:true,autoHideMenuBar:true,
    show:false,backgroundColor:'#030b13',title:'潮逆 · 沉钟之海',
    icon:path.join(__dirname,'game/art/socket.png'),
    webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,devTools:false,backgroundThrottling:!checking},
  });
  win.webContents.on('will-navigate',(e:Event)=>e.preventDefault());
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  if(!checking)win.once('ready-to-show',()=>win.show());
  await win.loadFile(path.join(__dirname,'game/index.html'));
  if(checking){
    const read=()=>win.webContents.executeJavaScript('window.openpixoState().page');
    const open=await read();
    await win.webContents.executeJavaScript("window.dispatchEvent(new KeyboardEvent('keydown',{code:'Enter'}))");
    const step=await read();
    if(open!=='title'||step!=='map')throw Error('Unexpected launch sequence');
    fs.writeFileSync(path.join(app.getPath('userData'),'boot.json'),JSON.stringify({open,step}));
    app.exit(0);
  }
}).catch((e:Error)=>{console.error(e.message);app.exit(1);});
