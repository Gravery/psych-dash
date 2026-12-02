// Servidor local do psychdash (porta 3001).
//
// Segurança:
// - A API do banco (/api/db) só responde a este computador e exige o token
//   secreto gerado a cada execução (cabeçalho X-PsychDash-Token). Sem CORS
//   aberto: só a origem do próprio servidor e o Vite de desenvolvimento.
// - O envio pelo celular (/m/<token>) usa links de uso temporário criados
//   pelo app; o token define paciente e categoria. Nomes de arquivo são
//   limpos e o arquivo nunca sai da pasta do paciente.
// - O modo navegador é servido daqui (127.0.0.1), a partir da pasta dist.

const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const PORT = 3001;
const API_TOKEN = crypto.randomBytes(32).toString('hex');
const UPLOAD_TTL_MS = 30 * 60 * 1000;
const MAX_UPLOAD_BYTES = 60 * 1024 * 1024; // corpo JSON com base64 (~45 MB de arquivo)
const MAX_API_BYTES = 2 * 1024 * 1024;
const DEV_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);

const uploadLinks = new Map(); // token -> { patientId, category, expiresAt }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json',
  '.wav': 'audio/wav',
};

const isLocalRequest = (req) => {
  const ip = req.socket.remoteAddress;
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
};

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Nome de arquivo seguro: só o nome base, sem caracteres reservados do Windows. */
const sanitizeFileName = (name) => {
  const base = path.basename(String(name || '')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim();
  const cut = base.slice(0, 150);
  return cut || `arquivo-${Date.now()}`;
};

/** Caminho livre dentro de dir: "nome (2).pdf" se já existir. */
const uniquePath = (dir, fileName) => {
  const ext = path.extname(fileName);
  const stem = fileName.slice(0, fileName.length - ext.length);
  let candidate = path.join(dir, fileName);
  for (let i = 2; fs.existsSync(candidate); i++) candidate = path.join(dir, `${stem} (${i})${ext}`);
  return candidate;
};

const isInside = (parent, child) => {
  const rel = path.relative(parent, child);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

const readBody = (req, limit) => new Promise((resolve, reject) => {
  let size = 0;
  const chunks = [];
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > limit) {
      reject(Object.assign(new Error('Arquivo grande demais.'), { status: 413 }));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  req.on('error', reject);
});

const sendJson = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
};

const getUploadLink = (token) => {
  const link = uploadLinks.get(token);
  if (!link) return null;
  if (Date.now() > link.expiresAt) {
    uploadLinks.delete(token);
    return null;
  }
  return link;
};

/** Cria um link de envio pelo celular, válido por 30 minutos. */
function createUploadLink({ patientId, category, host }) {
  const cleanCategory = ['general', 'anamnesis', 'timeline'].includes(category) ? category : 'general';
  const token = crypto.randomBytes(18).toString('base64url');
  uploadLinks.set(token, { patientId: String(patientId), category: cleanCategory, expiresAt: Date.now() + UPLOAD_TTL_MS });
  for (const [t, l] of uploadLinks) if (Date.now() > l.expiresAt) uploadLinks.delete(t);
  return `http://${host}:${PORT}/m/${token}`;
}

const mobilePage = (token, category) => {
  const categoryName = category === 'anamnesis' ? 'Anamnese' : category === 'timeline' ? 'Prontuário' : 'Documentos';
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Enviar para o psychdash</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #EEF1EA; color: #14261D; padding: 20px; }
  .card { max-width: 420px; margin: 24px auto; background: #fff; border-radius: 24px; padding: 28px 22px; box-shadow: 0 20px 40px -24px rgba(20,38,29,.4); text-align: center; }
  h1 { margin: 0 0 4px; font-size: 26px; letter-spacing: -.03em; } h1 b { color: #0D432C; }
  p { color: #435749; margin: 0; }
  label { display: block; margin: 24px 0; padding: 36px 16px; border: 2px dashed #0F5135; border-radius: 18px; background: #DCEFE3; color: #0D432C; font-weight: 600; cursor: pointer; }
  input { display: none; }
  button { width: 100%; min-height: 52px; border: 0; border-radius: 999px; background: #0F5135; color: #fff; font-size: 16px; font-weight: 700; }
  button:disabled { opacity: .45; }
  #status { margin-top: 18px; min-height: 24px; font-weight: 600; }
  #name { margin-top: 8px; font-size: 14px; word-break: break-all; }
</style>
</head>
<body>
  <div class="card">
    <h1>psych<b>dash</b></h1>
    <p>Enviar para: <strong>${escapeHtml(categoryName)}</strong></p>
    <label for="f">Toque para escolher um arquivo<div id="name"></div><input type="file" id="f"></label>
    <button id="send">Enviar para o computador</button>
    <div id="status" role="status"></div>
    <p style="font-size: 12px; margin-top: 12px">Este link vale por 30 minutos e só funciona na mesma rede Wi-Fi.</p>
  </div>
  <script>
    const token = ${JSON.stringify(token)};
    const f = document.getElementById('f'), btn = document.getElementById('send'), st = document.getElementById('status');
    f.onchange = () => { document.getElementById('name').textContent = f.files[0] ? f.files[0].name : ''; };
    btn.onclick = () => {
      const file = f.files[0];
      if (!file) { st.textContent = 'Escolha um arquivo primeiro.'; return; }
      btn.disabled = true; st.textContent = 'Enviando…';
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const r = await fetch('/api/mobile-upload', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, fileName: file.name, fileData: String(reader.result).split(',')[1] }) });
          const res = await r.json();
          if (!res.success) throw new Error(res.error || 'Falha no envio');
          st.textContent = 'Enviado! O arquivo já está no computador.';
          f.value = ''; document.getElementById('name').textContent = '';
        } catch (e) { st.textContent = 'Erro: ' + e.message; }
        btn.disabled = false;
      };
      reader.readAsDataURL(file);
    };
  </script>
</body>
</html>`;
};

const serveStatic = (req, res, distDir) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let filePath = path.join(distDir, urlPath === '/' ? 'index.html' : urlPath);
  if (filePath !== path.join(distDir, 'index.html') && !isInside(distDir, filePath)) {
    res.writeHead(403); res.end(); return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) filePath = path.join(distDir, 'index.html');
  if (!fs.existsSync(filePath)) { res.writeHead(404); res.end('Interface não encontrada. Gere o build com "npm run build".'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
};

function startLocalServer({ getDb, app, distDir }) {
  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const local = isLocalRequest(req);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    // CORS apenas para o Vite em desenvolvimento; nenhum outro site pode ler as respostas.
    if (origin && DEV_ORIGINS.has(origin) && local) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-PsychDash-Token');
    }
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    try {
      const url = new URL(req.url, 'http://x');

      // Página de envio pelo celular
      if (req.method === 'GET' && url.pathname.startsWith('/m/')) {
        const token = url.pathname.slice(3);
        const link = getUploadLink(token);
        if (!link) {
          res.writeHead(410, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<p style="font-family:system-ui;padding:24px">Este link expirou. Gere um novo QR code no psychdash.</p>');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(mobilePage(token, link.category));
        return;
      }

      // Recebe o arquivo do celular
      if (req.method === 'POST' && url.pathname === '/api/mobile-upload') {
        const { token, fileName, fileData } = JSON.parse(await readBody(req, MAX_UPLOAD_BYTES));
        const link = getUploadLink(token);
        if (!link) return sendJson(res, 403, { error: 'Link expirado ou inválido.' });
        if (!fileData) return sendJson(res, 400, { error: 'Arquivo vazio.' });

        const docsDir = path.join(app.getPath('userData'), 'patient_documents', path.basename(link.patientId));
        fs.mkdirSync(docsDir, { recursive: true });
        const destPath = uniquePath(docsDir, sanitizeFileName(fileName));
        if (!isInside(docsDir, destPath)) return sendJson(res, 400, { error: 'Nome de arquivo inválido.' });

        fs.writeFileSync(destPath, Buffer.from(fileData, 'base64'));
        getDb().prepare('INSERT INTO documents (id, patient_id, name, path, category) VALUES (?, ?, ?, ?, ?)')
          .run(crypto.randomUUID(), link.patientId, path.basename(destPath), destPath, link.category);
        app.emit('refresh-patient-data', { patientId: link.patientId });
        return sendJson(res, 200, { success: true });
      }

      // Daqui para baixo: só este computador.
      if (!local) return sendJson(res, 403, { error: 'Acesso permitido apenas neste computador.' });

      // API do banco para o modo navegador
      if (req.method === 'POST' && url.pathname === '/api/db') {
        if (!safeEqual(req.headers['x-psychdash-token'], API_TOKEN)) return sendJson(res, 401, { error: 'Não autorizado.' });
        const { action, sql, bind } = JSON.parse(await readBody(req, MAX_API_BYTES));
        const stmt = getDb().prepare(String(sql));
        const result = action === 'query' ? stmt.all(bind || []) : stmt.run(bind || []);
        return sendJson(res, 200, result);
      }

      // Interface para o modo navegador
      if (req.method === 'GET' && distDir) return serveStatic(req, res, distDir);

      res.writeHead(404); res.end();
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.status ? err.message : 'Erro interno.' });
      if (!err.status) console.error('Servidor local:', err.message);
    }
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.warn(`Servidor local: porta ${PORT} em uso. Outra instância deve estar ativa.`);
    else console.error('Servidor local:', err.message);
  });

  // 0.0.0.0 para o celular alcançar o envio; a API do banco recusa quem não é este computador.
  server.listen(PORT, '0.0.0.0', () => console.log(`Servidor local na porta ${PORT}`));
  return server;
}

/** Endereço do modo navegador, com o token no fragmento (não vai para o servidor nem para logs). */
const browserModeUrl = (devUrl) => `${devUrl || `http://127.0.0.1:${PORT}/`}#token=${API_TOKEN}`;

module.exports = { startLocalServer, createUploadLink, browserModeUrl, sanitizeFileName, PORT };
