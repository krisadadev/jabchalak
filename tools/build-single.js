// Builds jabchalak.html, the whole app in one file that runs without a server.
// Run: node tools/build-single.js
const fs = require('fs'), path = require('path');
process.chdir(path.join(__dirname, '..'));
const read = f => fs.readFileSync(f, 'utf8');
const uri = name => `data:image/${path.extname(name).slice(1)};base64,` + fs.readFileSync('assets/' + name).toString('base64');

const css = read('assets/app.css').replace(/url\("([^"?]+)(\?v=\d+)?"\)/g, (m, name) => name === 'hero.webp' ? 'none' : `url("${uri(name)}")`);
const assets = {};
fs.readdirSync('assets').filter(f => /^(gift|ring|ball|step|icon)/.test(f)).forEach(f => { assets[f] = uri(f); });
const script = s => '<script>\n' + s.replace(/<\/script/gi, '<\\/script') + '\n</script>';

let html = read('index.html');
const swap = (find, text) => {
  if (!find.test(html)) throw new Error('not found in index.html: ' + find);
  html = html.replace(find, () => text);
};
swap(/<meta http-equiv="Content-Security-Policy"[^>]*>/, `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src data:">`);
swap(/<link rel="icon"[^>]*>/, `<link rel="icon" href="${assets['icon.png']}" type="image/png">`);
swap(/<link rel="stylesheet" href="assets\/app\.css[^>]*>/, '<style>\n' + css + '\n</style>');
swap(/<script src="assets\/qr\.js[^>]*><\/script>\r?\n/, '');
swap(/<script src="assets\/sound\.js[^>]*><\/script>/, script('window.JC_ASSETS = ' + JSON.stringify(assets) + ';') + '\n' + script(read('tools/offline.js')) + '\n' + script(read('assets/sound.js')));
swap(/<script src="assets\/app\.js[^>]*><\/script>/, script(read('assets/app.js')));
fs.writeFileSync('jabchalak.html', html);
console.log('jabchalak.html', Math.round(fs.statSync('jabchalak.html').size / 1024) + ' KB');
