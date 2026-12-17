'use strict';
// node tools/logify/prepare.cjs <Logify 1.0.1 folder> <new Logify folder>
// Never modify the installed provider or copy its runtime account data.
const fs = require('node:fs');
const path = require('node:path');
function prepare(source, destination) {
  source = path.resolve(source);
  destination = path.resolve(destination);
  const relative = path.relative(source, destination);
  if (fs.existsSync(destination) || (!path.isAbsolute(relative) && !relative.startsWith('..' + path.sep))) {
    throw Error('Choose a new sibling folder outside the original app');
  }
  const project = path.join('resources', 'app');
  const read = name => fs.readFileSync(path.join(source, project, name), 'utf8');
  const meta = JSON.parse(read('package.json'));
  if (meta.name !== 'logify' || meta.version !== '1.0.1') throw Error('Expected Logify 1.0.1');
  const edit = (name, replacements) => {
    let s = read(name);
    for (const [find, change] of replacements) {
      if (s.split(find).length !== 2) throw Error('Unexpected Logify source in ' + name);
      s = s.replace(find, () => change);
    }
    return s;
  };
  const index = edit('index.js', [
    ['renew-justify|logify-profile', 'renew-justify|logify-profile|hush-connect|hush-renew'],
    ["mode:cmd[1]==='logify-profile'", "mode:cmd[1].startsWith('hush-')?cmd[1]:cmd[1]==='logify-profile'"],
    ["if (task?.mode==='renew')", "if (task?.mode==='renew'||task?.mode==='hush-renew')"],
    ["if (mode==='profile')", [
      "if (mode==='hush-connect' || mode==='hush-renew') return await identity.hush(nonce,mode==='hush-renew',async code=>{",
      "      const r=await dialog.showMessageBox(win,{type:'question',title:'Logify',message:'Войти в «Тише»?',",
      "        detail:'Код сверки   '+code+'\\n\\nСравните код с окном игры. Имя приложения не проверено. Подтверждайте только свой запрос.\\n\\nИгра получит доступ к действиям от имени вашего аккаунта, включая сохранения, покупки и друзей. Обновление доступа возможно до 8 часов, пока открыты игра и Logify. Пароль остаётся в Logify.',",
      "        buttons:['Отмена','Войти в «Тише»'],defaultId:0,cancelId:0,noLink:true});",
      "      return r.response===1;",
      "    });",
      "    if (mode==='profile')",
    ].join('\n')],
  ]);
  const identity = edit('identity.js', [
    ['let session, pending;', "let session, pending;\nconst hush = require('./hush-grant.cjs')({wire,current:()=>session,check:checkLogify,token});"],
    ['  session = s;', '  if (!s || session?.user.id !== s.user.id) hush.revoke();\n  session = s;'],
    ['module.exports = {savePhoto', 'module.exports = {hush:hush.connect,savePhoto'],
  ]);
  const ui = edit('ui.js', [
    ["s.waiting==='profile'?", "s.waiting==='hush-connect'?'Войдите, чтобы продолжить в «Тише».':s.waiting==='profile'?"],
  ]);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.mkdirSync(destination);
  for (const f of fs.readdirSync(source, { withFileTypes: true })) {
    if (f.isFile() && /^(?:Logify\.exe|LICENSE|LICENSES.chromium.html|version|vk_swiftshader_icd\.json|[\w-]+\.(?:dll|pak|dat|bin))$/i.test(f.name)) {
      fs.copyFileSync(path.join(source, f.name), path.join(destination, f.name));
    }
  }
  const locales = path.join(destination, 'locales');
  fs.mkdirSync(locales);
  for (const lang of ['en-US.pak', 'ru.pak']) fs.copyFileSync(path.join(source, 'locales', lang), path.join(locales, lang));
  const out = path.join(destination, project);
  fs.mkdirSync(out, { recursive: true });
  for (const name of ['index.html','preload.js','logify-wire.js','pick-avatar.js','style.css','webify.js']) {
    fs.copyFileSync(path.join(source, project, name), path.join(out, name));
  }
  fs.copyFileSync(path.join(__dirname, 'hush-grant.cjs'), path.join(out, 'hush-grant.cjs'));
  fs.writeFileSync(path.join(out, 'index.js'), index);
  fs.writeFileSync(path.join(out, 'identity.js'), identity);
  fs.writeFileSync(path.join(out, 'ui.js'), ui);
  fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify({ ...meta, version: '1.0.1-hush.1' }, null, 2));
}
if (require.main === module) prepare(process.argv[2], process.argv[3]);
module.exports = { prepare };
