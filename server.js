// Luga em Batalha: projeto separado do jogo do Luga. A lógica da batalha fica em batalha/servidor.js.
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { criarPages } from './github-pages.js';
import { montaBatalha } from './batalha/servidor.js';

const PORT = process.env.PORT || 3000;
const app = express();
app.get('/saude', (_q, res) => res.json({ ok: true, ia: !!process.env.OPENAI_API_KEY, fish: !!process.env.FISH_API_KEY, vozLuga: !!process.env.FISH_VOICE_ID, vozChico: !!process.env.STREAMER_VOICE_ID }));
app.get('/estado', (_q, res) => res.redirect('/batalha/estado'));
// se o GitHub Pages do repositório estiver ligado, modelos e imagens saem por lá (não gastam a franquia da Render)
const pages = criarPages('public', new URL('./public', import.meta.url).pathname, 'models/luga_mx.glb');
app.use((req, res, next) => { let rel = ''; try { rel = decodeURIComponent(req.path); } catch { } if ((req.method === 'GET' || req.method === 'HEAD') && pages.redirecionar(res, rel)) return; next(); });
app.use(express.static('public', { maxAge: '1h', setHeaders: (res, arq) => { if (/\.(html|js)$/.test(arq)) res.setHeader('Cache-Control', 'no-cache'); } }));
// fotos de perfil do TikTok
const fotos = new Map();
app.get('/foto', async (req, res) => {
  const u = String(req.query.u || '');
  let host = ''; try { host = new URL(u).hostname; } catch { }
  if (!/^https:/.test(u) || !/(tiktokcdn|byteimg|ibyteimg|muscdn)/.test(host) || !/\.com$/.test(host)) return res.status(400).end();
  try {
    let f = fotos.get(u);
    if (!f) {
      const r = await fetch(u); if (!r.ok) return res.status(404).end();
      f = { tipo: r.headers.get('content-type') || 'image/jpeg', buf: Buffer.from(await r.arrayBuffer()) };
      if (f.buf.length > 2e6) return res.status(413).end();
      fotos.set(u, f); if (fotos.size > 300) fotos.delete(fotos.keys().next().value);
    }
    res.set('Content-Type', f.tipo); res.set('Cache-Control', 'public, max-age=86400'); res.send(f.buf);
  } catch { res.status(502).end(); }
});

const http = createServer(app);
const io = new Server(http, { cors: { origin: '*' } });
montaBatalha({ app, io });
http.listen(PORT, () => console.log('Luga em Batalha no ar na porta', PORT));
