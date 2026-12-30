// LUGA EM BATALHA (tela): só o Luga em pé, de frente pra câmera, e o Chico na bolinha.
// Feito pra ser MUITO leve (o PC da live não tem placa de vídeo): a rua é uma imagem pronta e o único objeto 3D é o Luga.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { preparaRetarget, converteClipe } from './retarget.js';

const qs = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
// &leve=1 / &leve=2: menos pixels e menos quadros (batalha no PC sem placa de vídeo)
const LEVE = Math.max(0, Math.min(2, parseInt(qs.get('leve') || '0', 10) || 0));
const FPS = Math.max(12, Math.min(60, parseInt(qs.get('fps') || (LEVE ? '24' : '30'), 10) || 30));
const GANHO = Math.max(.2, Math.min(5, parseFloat(qs.get('volume') || '2.4')));
const rnd = (a, b) => a + Math.random() * (b - a), sorteia = (l) => l[Math.floor(Math.random() * l.length)];
const espera = (s) => new Promise(r => setTimeout(r, s * 1000));

// ---------------- tela sempre vertical 9:16
const palco = $('palco'); let SW = 0, SH = 0;
const renderer = new THREE.WebGLRenderer({ antialias: !LEVE, powerPreference: 'high-performance' });
const ESC_MAX = Math.min([1.5, .85, .7][LEVE], (devicePixelRatio || 1) * (LEVE ? .85 : 1.5)), ESC_MIN = LEVE === 2 ? .5 : .6; let escala = ESC_MAX;
function mede() {
  SH = innerHeight; SW = Math.round(SH * 9 / 16); if (SW > innerWidth) { SW = innerWidth; SH = Math.round(SW * 16 / 9); }
  palco.style.width = SW + 'px'; palco.style.height = SH + 'px'; palco.style.setProperty('--u', SW / 100 + 'px');
  renderer.setPixelRatio(escala); renderer.setSize(SW, SH);
}
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
$('cena').appendChild(renderer.domElement); mede(); addEventListener('resize', mede);

// ---------------- cena: a câmera e o sol estão no MESMO lugar de quando a imagem da rua foi tirada
const ANG = 50 * Math.PI / 180, DIST = 4.6; // (imagem: fov 50, ângulo 50°, distância 4.6)
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 9 / 16, .1, 60);
camera.position.set(-Math.sin(ANG) * DIST, 1.25, Math.cos(ANG) * DIST); camera.lookAt(0, 1, 0);
scene.add(new THREE.HemisphereLight(0xeaf6ff, 0x9a9484, 2.1));
const sol = new THREE.DirectionalLight(0xfff1d6, 2.5); sol.position.set(-6, 14, 4); scene.add(sol);
const frente = new THREE.DirectionalLight(0xffffff, .9); frente.position.copy(camera.position); scene.add(frente);
const fundo = new THREE.TextureLoader().load('img/batalha_fundo.webp'); fundo.colorSpace = THREE.SRGBColorSpace; fundo.generateMipmaps = false; fundo.minFilter = THREE.LinearFilter; scene.background = fundo;
// zoom e balanço da câmera: recorta a imagem e a câmera 3D do mesmo jeito, então o pé do Luga nunca escorrega no chão
const recorte = { s: .9, x: 0, y: 0 };
function aplicaRecorte(s, cx, cy) {
  s = Math.min(.98, s); const x = Math.max(0, Math.min(1 - s, cx - s / 2)), y = Math.max(0, Math.min(1 - s, cy - s / 2));
  camera.setViewOffset(9, 16, x * 9, y * 16, s * 9, s * 16);
  fundo.repeat.set(s, s); fundo.offset.set(x, 1 - y - s);
}

// ---------------- Luga
const luga = { obj: null, mixer: null, ac: {}, atual: null, nome: '', falando: false, cabeca: null, qRepouso: null, giro: 0, ocupado: false, voz: 0, olha: 0, olhaAlvo: 0 };
const ALTURA = 1.62, UMA = ['comemorando', 'gesto_bravo', 'pulo'];
const USA = ['parado', 'entediado', 'batendo_o_pe', 'gesto_bravo', 'comemorando', 'empolgado', 'conversando', 'conversando_2', 'discutindo', 'nao_irritado', 'danca_da_galinha', 'samba', 'danca_boba', 'pulo', 'agachando', 'chorando'];
function toca(nome, fade = .35, vel = 1) {
  const a = luga.ac[nome]; if (!a) return 0;
  if (luga.atual === a && !UMA.includes(nome)) { a.timeScale = vel; return a.getClip().duration; }
  const antes = luga.atual;
  if (antes === a) a.stop();
  a.reset(); a.enabled = true; a.setEffectiveWeight(1); a.timeScale = vel; a.play();
  if (antes && antes !== a) antes.crossFadeTo(a, fade, false);
  luga.atual = a; luga.nome = nome; return a.getClip().duration / vel;
}
let pronto = false;
(async () => {
  try {
    const L = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const [g, ga] = await Promise.all([L.loadAsync(LEVE ? 'models/luga_leve.glb' : 'models/luga_mx.glb'), L.loadAsync('models/luga_anims.glb')]);
    const m = g.scene, b = new THREE.Box3().setFromObject(m); m.scale.setScalar(ALTURA / (b.max.y - b.min.y)); m.updateMatrixWorld(true);
    const rt = preparaRetarget(m); m.position.y = -new THREE.Box3().setFromObject(m).min.y;
    m.traverse(o => { if (o.isMesh) o.frustumCulled = false; if (o.isBone && /Head$/.test(o.name)) luga.cabeca = o; });
    luga.qRepouso = luga.cabeca.getWorldQuaternion(new THREE.Quaternion()).invert();
    luga.obj = new THREE.Group(); luga.obj.add(m); luga.obj.rotation.y = -ANG; scene.add(luga.obj); // de frente pra câmera
    luga.mixer = new THREE.AnimationMixer(m);
    for (const c of ga.animations) if (USA.includes(c.name)) { const a = luga.mixer.clipAction(converteClipe(c, rt)); if (UMA.includes(c.name)) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; } luga.ac[c.name] = a; }
    // sombra no chão: uma mancha macia, sem sombra calculada
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const c2 = cv.getContext('2d'), gr = c2.createRadialGradient(32, 32, 4, 32, 32, 32); gr.addColorStop(0, 'rgba(30,25,35,.62)'); gr.addColorStop(.55, 'rgba(30,25,35,.34)'); gr.addColorStop(1, 'rgba(30,25,35,0)'); c2.fillStyle = gr; c2.fillRect(0, 0, 64, 64);
    const sombra = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.15), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: 6000 })); sombra.material.map.colorSpace = THREE.SRGBColorSpace; sombra.rotation.x = -Math.PI / 2; sombra.position.set(.12, .01, 0); luga.obj.add(sombra);
    toca('parado', 0); pronto = true; $('carregando').style.display = 'none';
  } catch (e) { $('carregando').textContent = 'Não consegui carregar o Luga: ' + e.message; }
})();

// parado e falando (sem ação): troca de jeito pra não ficar sempre igual
const FALAS_CALMO = ['conversando', 'conversando_2', 'nao_irritado'], FALAS_BATALHA = ['discutindo', 'conversando_2', 'nao_irritado', 'conversando'];
let trocaPose = 0;
function base() { // volta pro que ele devia estar fazendo agora
  if (luga.falando) toca(sorteia((batalha.ativa ? FALAS_BATALHA : FALAS_CALMO).filter(n => n !== luga.nome)), .4, batalha.ativa ? 1.15 : 1);
  else toca(batalha.ativa && batalha.estado === 'perdendo' ? 'batendo_o_pe' : 'parado', .45);
  trocaPose = performance.now() / 1000 + rnd(5, 8);
}
const DANCAS = ['samba', 'danca_boba', 'danca_da_galinha']; let ultDanca = '';
const ACOES = {
  encara: async () => { await espera(toca('gesto_bravo', .3, 1.5) * .85); },
  aponta: async () => { toca('discutindo', .3, 1.1); await espera(4.5); },
  anima: async () => { toca('empolgado', .3, 1.15); await espera(5); },
  birra: async () => { toca('batendo_o_pe', .25, 1.5); await espera(2.6); await espera(toca('gesto_bravo', .3, 1.7) * .8); },
  contente: async () => { await espera(toca('comemorando', .25, 1.1) * .9); },
  comemora: async () => { confete(24); await espera(toca('comemorando', .25) * .9); toca('empolgado', .3); await espera(3); },
  danca: async () => { confete(18); ultDanca = sorteia(DANCAS.filter(d => d !== ultDanca)); toca(ultDanca, .35); await espera(9); },
  festa: async () => { confete(60); await espera(toca('comemorando', .2, 1.1) * .9); confete(60); toca('samba', .35, 1.1); await espera(8); confete(40); await espera(3); },
  prenda: async () => { toca('chorando', .4, 1.2); await espera(3.8); toca('danca_da_galinha', .35, 1.15); await espera(10); }, // perdeu: paga a prenda
  aquece: async () => { await espera(Math.min(4, toca('agachando', .4, 1.1))); toca('empolgado', .4, .9); await espera(3); },
  olhaChico: async () => { luga.olhaAlvo = 1; await espera(2.6); luga.olhaAlvo = 0; },
};
let acaoN = 0;
async function fazAcao(a) {
  if (!pronto || !ACOES[a]) return;
  if (a === 'olhaChico') { ACOES[a](); return; }
  const n = ++acaoN; luga.ocupado = true;
  await ACOES[a](); if (n !== acaoN) return;
  luga.ocupado = false; base();
}
// teclado (com a janela selecionada): Espaço pula, Shift dança
addEventListener('keydown', (e) => {
  if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName) || e.repeat || !pronto) return;
  if (e.code === 'Space') { e.preventDefault(); const n = ++acaoN; luga.ocupado = true; const d = toca('pulo', .1); setTimeout(() => { if (n === acaoN) { luga.ocupado = false; base(); } }, d * 900); }
  else if (/^Shift/.test(e.code)) fazAcao('danca');
});

// ---------------- folhinhas caindo (a cena nunca fica parada) e confete da festa
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const NF = 14, NC = 110, papel = new THREE.InstancedMesh(new THREE.PlaneGeometry(.055, .085), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }), NF + NC); papel.frustumCulled = false; scene.add(papel);
const direita = new THREE.Vector3(Math.cos(ANG), 0, Math.sin(ANG)), fundoDir = new THREE.Vector3(Math.sin(ANG), 0, -Math.cos(ANG));
const pap = Array.from({ length: NF + NC }, (_, i) => ({ folha: i < NF, vivo: i < NF, x: rnd(-1.6, 1.6), y: rnd(0, 3.4), z: rnd(-.6, 1.6), vx: 0, vy: 0, g: rnd(0, 6), vg: rnd(1, 3), tam: rnd(.7, 1.15) }));
pap.forEach((p, i) => papel.setColorAt(i, _c.set(p.folha ? sorteia(['#ffb3c6', '#ffd23f', '#9ad36a', '#ff8fab']) : sorteia(['#ffd23f', '#ff5d8f', '#4cc9f0', '#80ed99', '#c77dff', '#ff8c42']))));
function confete(n) { for (const p of pap) { if (p.folha || p.vivo) continue; Object.assign(p, { vivo: true, x: rnd(-.3, .3), y: 1.5, z: rnd(-.5, .3), vx: rnd(-1.5, 1.5), vy: rnd(2.2, 4.6), vg: rnd(4, 10) }); if (--n <= 0) break; } }
function animaPapel(dt, t) {
  pap.forEach((p, i) => {
    if (p.folha) { p.y -= dt * .32 * p.tam; p.x += dt * (.12 + Math.sin(t * .9 + p.g) * .22); if (p.y < 0) { p.y = 3.4; p.x = rnd(-1.9, 1.3); } }
    else if (p.vivo) { p.vy -= dt * 5; p.vy = Math.max(p.vy, -1.1); p.vx *= 1 - dt * .8; p.x += p.vx * dt; p.y += p.vy * dt; if (p.y < 0) p.vivo = false; }
    p.g += dt * p.vg * (p.folha ? .5 : 1);
    _p.copy(direita).multiplyScalar(p.x).addScaledVector(fundoDir, p.z); _p.y = p.y;
    _m.compose(_p, _q.setFromEuler(_e.set(p.g, p.g * .7, p.g * .4)), _s.setScalar(p.vivo ? p.tam : 0)); papel.setMatrixAt(i, _m);
  });
  papel.instanceMatrix.needsUpdate = true;
}

// ---------------- Chico (bolinha): respira, olha pros lados, pisca e mexe com a voz — os mesmos movimentos do jogo do Luga
const chico = { falando: false, nivel: 0, prox: 3, tipo: null, t: 0, dur: 2, dir: 1, pisca: 2, ate: 0, fechado: false, dupla: false, ult: 0 };
const stCab = $('st-cabeca'), stCorpo = $('st-corpo'), FOTO = { false: 'url(img/streamer_aberto.webp)', true: 'url(img/streamer_fechado.webp)' };
for (const f of ['aberto', 'fechado']) new Image().src = `img/streamer_${f}.webp`;
if (qs.get('streamer') === '0') $('streamer').style.display = $('st-nome').style.display = 'none';
function animaChico(t) {
  const dt = Math.min(.15, t - chico.ult); if (t - chico.ult < (LEVE === 2 ? 1 / 12 : LEVE ? 1 / 15 : 1 / 30)) return; chico.ult = t;
  const alvo = chico.falando ? nivelAudio() || .35 + .3 * Math.sin(t * 6) : 0; chico.nivel += (alvo - chico.nivel) * Math.min(1, dt * 9);
  chico.prox -= dt;
  if (chico.prox <= 0 && !chico.falando && !chico.tipo) { chico.tipo = sorteia(['olha', 'olha', 'inclina', 'acena', 'ajeita']); chico.t = 0; chico.dir = Math.random() < .5 ? -1 : 1; chico.dur = rnd(1.6, 3.2); chico.prox = rnd(3.5, 8); }
  let gx = 0, gy = 0, gr = 0, cr = 0;
  if (chico.tipo) {
    chico.t += dt; const k = Math.min(1, chico.t / chico.dur), v = Math.sin(Math.PI * k), d = chico.dir;
    if (chico.tipo === 'olha') { gx = d * 1.4 * v; gr = d * 1.2 * v; } else if (chico.tipo === 'inclina') gr = d * 3 * v; else if (chico.tipo === 'acena') gy = Math.max(0, Math.sin(k * Math.PI * 4)) * 1.1 * (1 - k); else { cr = d * .8 * v; gy = -.6 * v; }
    if (k >= 1) chico.tipo = null;
  }
  const resp = (Math.sin(t * 1.4) + 1) / 2, bal = Math.sin(t * .37) * .45 + cr, fala = chico.falando ? Math.sin(t * 2.4) * 1.1 * Math.min(1, chico.nivel + .2) : 0;
  stCorpo.style.transform = `rotate(${bal.toFixed(2)}deg) scale(${(1 + resp * .01).toFixed(4)},${(1 + resp * .022).toFixed(4)})`;
  stCab.style.transform = `translate(${(gx + Math.sin(t * .31) * .5 + bal * .9).toFixed(2)}%,${(-resp * 1.4 + gy + (chico.falando ? Math.sin(t * 3.1) * .5 * chico.nivel : 0)).toFixed(2)}%) rotate(${(Math.sin(t * .45) * .8 + Math.sin(t * 1.13) * .35 + fala + gr + bal * .6).toFixed(2)}deg)`;
  if (t > chico.pisca) { chico.ate = t + .14; chico.pisca = chico.dupla ? t + .3 : t + rnd(2.2, 6); chico.dupla = !chico.dupla && Math.random() < .2; }
  const f = t < chico.ate; if (f !== chico.fechado) { chico.fechado = f; stCab.style.backgroundImage = FOTO[f]; }
}

// ---------------- voz
const audioEl = new Audio(); let actx = null, analisador = null, ligado = false, temVoz = true; const ondas = new Uint8Array(256);
let sock = null; const relata = (t) => { console.warn(t); try { sock?.emit('log', t); } catch { } };
async function ligaSom() {
  if (ligado) { if (actx.state !== 'running') actx.resume().catch(() => { }); return; }
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state !== 'running') await Promise.race([actx.resume(), espera(.3)]).catch(() => { });
    if (actx.state !== 'running' || ligado) return;
    ligado = true;
    const src = actx.createMediaElementSource(audioEl), g = actx.createGain(), lim = actx.createDynamicsCompressor(); g.gain.value = GANHO;
    lim.threshold.value = -6; lim.knee.value = 4; lim.ratio.value = 14; lim.attack.value = .003; lim.release.value = .18;
    analisador = actx.createAnalyser(); analisador.fftSize = 256; src.connect(analisador); src.connect(g); g.connect(lim); lim.connect(actx.destination);
  } catch (e) { relata('som: ' + e.message); }
}
function nivelAudio() { if (!analisador || audioEl.paused) return 0; analisador.getByteTimeDomainData(ondas); let e = 0; for (const x of ondas) { const v = (x - 128) / 128; e += v * v; } return Math.min(1, Math.sqrt(e / ondas.length) * 5.5); }
async function falar(texto, url, ehChico, rapido) {
  const dur0 = Math.max(1.8, texto.length / (rapido ? 17 : 14.5));
  if (!temVoz) return espera(dur0); // outra tela já está falando: esta fica muda
  if (url) {
    try {
      audioEl.src = url; await ligaSom(); const fim = new Promise(r => { audioEl.onended = audioEl.onerror = r; }); await audioEl.play();
      return await Promise.race([fim, espera(Math.max(25, dur0 * 2.5))]);
    } catch (e) { relata('áudio falhou: ' + e.name + ' ' + e.message); }
  }
  if (!url && 'speechSynthesis' in window) {
    const u = new SpeechSynthesisUtterance(texto); u.lang = 'pt-BR'; u.pitch = ehChico ? 1.15 : .7; u.rate = rapido ? 1.2 : 1;
    const fim = new Promise(r => { u.onend = u.onerror = r; }); speechSynthesis.speak(u); return Promise.race([Promise.all([fim, espera(dur0 * .8)]), espera(dur0 + 6)]);
  }
  return espera(dur0);
}

// ---------------- balão (só de quem mandou agrado) e faixa da batalha
let batalha = { ativa: false, oponente: '', estado: 'empate' };
const inicial = (n) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#e07a2f"/><text x="20" y="28" font-size="22" font-weight="bold" text-anchor="middle" fill="#fff" font-family="Arial">${/\p{L}/u.exec(n || '')?.[0].toUpperCase() || '?'}</text></svg>`);
function mostraBalao(f) {
  const b = $('balao'); b.textContent = '';
  for (const p of f.pessoas || [{ nome: f.nome, foto: f.foto }]) { const l = document.createElement('div'), i = document.createElement('img'), s = document.createElement('span'); l.className = 'b-p'; i.className = 'b-f'; i.onerror = () => { i.onerror = null; i.src = inicial(p.nome); }; i.src = p.foto || inicial(p.nome); s.textContent = p.nome; l.append(i, s); b.append(l); }
  if (f.presenteImg && (f.pessoas || []).length < 2) { const i = document.createElement('img'); i.className = 'b-g'; i.onerror = () => i.remove(); i.src = f.presenteImg; b.lastChild.append(i); if (f.qtd > 1) { const q = document.createElement('b'); q.textContent = f.qtd + 'x'; b.lastChild.append(q); } }
  b.classList.add('on');
}
function atualizaBatalha(b) {
  const comecou = b.ativa && !batalha.ativa, mudou = b.ativa !== batalha.ativa || b.estado !== batalha.estado; batalha = b;
  palco.classList.toggle('em-batalha', !!b.ativa);
  if (b.ativa) $('titulo').querySelector('span').textContent = 'VS ' + (b.oponente || 'OPONENTE');
  if (comecou) $('titulo').animate([{ transform: 'scale(.4) rotate(-8deg)' }, { transform: 'scale(1.12) rotate(-2deg)' }, { transform: 'none' }], { duration: 700, easing: 'ease-out' });
  if (mudou && pronto && !luga.ocupado && !luga.falando) base();
}

// ---------------- fila de falas (o servidor manda na ordem; os lances da batalha passam na frente)
const fila = [], vistas = new Set(); let tocando = false, desde = 0;
function recebeFala(f) {
  if (vistas.has(f.id)) return; vistas.add(f.id); if (vistas.size > 300) vistas.clear();
  if (f.batalha) atualizaBatalha(f.batalha);
  const k = f.tipo === 'batalha' ? fila.findIndex(x => x.tipo !== 'batalha') : -1; if (k >= 0) fila.splice(k, 0, f); else fila.push(f);
  proxima();
}
async function proxima() {
  if (tocando || !fila.length || !pronto) { if (!pronto && fila.length) setTimeout(proxima, 500); return; }
  tocando = true; desde = performance.now(); const f = fila.shift(), rap = !!f.rapido || batalha.ativa;
  try {
    if (f.tipo === 'streamer') { // o Chico: só a voz; o Luga dá uma olhada pra ele
      chico.falando = true; chico.tipo = null; luga.olhaAlvo = .7; await falar(f.resposta, f.audio, true, false); chico.falando = false; luga.olhaAlvo = 0;
    } else {
      if (f.tipo === 'presente') mostraBalao(f);
      luga.falando = true;
      if (f.acao && f.acao !== 'olhaChico') fazAcao(f.acao); else { if (f.acao) fazAcao(f.acao); if (!luga.ocupado) base(); }
      await falar(f.resposta, f.audio, false, rap);
      luga.falando = false; if (!luga.ocupado) base();
      if (f.tipo === 'presente') { await espera(rap ? .4 : 1); $('balao').classList.remove('on'); }
      if (['ganhou', 'perdeu'].includes(f.sub)) await espera(5); // deixa a festa ou a prenda aparecer
    }
  } catch (e) { relata('fala: ' + e.message); luga.falando = chico.falando = false; }
  sock?.emit('tocou', f.id);
  await espera(rap ? .2 : .5); tocando = false; proxima();
}

// ---------------- quadro a quadro
let ultQuadro = 0, ult = 0; const perf = { n: 0, t: 0 }, qCab = new THREE.Quaternion(), qAux = new THREE.Quaternion(), EY = new THREE.Vector3(0, 1, 0), EX = new THREE.Vector3(1, 0, 0);
function loop(agora) {
  requestAnimationFrame(loop);
  if (agora - ultQuadro < 1000 / FPS - 3) return; ultQuadro = agora;
  const t = agora / 1000, dt = Math.min(.1, t - (ult || t)), real = t - (ult || t); ult = t;
  if (pronto) {
    luga.mixer.update(dt);
    if (!luga.ocupado && t > trocaPose && trocaPose) { if (luga.falando) base(); else if (!batalha.ativa && luga.nome === 'parado' && Math.random() < .35) { toca('entediado', .5); trocaPose = t + 9; } else base(); }
    // sempre de frente: se a dança virar o rosto pro lado, o boneco desvira quase tudo (o público some quando ele aparece de costas)
    luga.obj.rotation.y = 0; luga.obj.updateMatrixWorld(true); luga.cabeca.getWorldQuaternion(qCab).multiply(luga.qRepouso); _p.set(0, 0, 1).applyQuaternion(qCab);
    const vira = Math.atan2(_p.x, _p.z), dif = Math.atan2(Math.sin(vira - luga.giro), Math.cos(vira - luga.giro)); luga.giro += dif * Math.min(1, dt * 9); luga.obj.rotation.y = -ANG - luga.giro * .8;
    // a cabeça acompanha a voz (a boca dele não abre) e vira de leve pro Chico na hora do papo
    const alvo = luga.falando ? nivelAudio() || .3 + .3 * Math.sin(t * 9) * Math.sin(t * 3.1) : 0; luga.voz += (alvo - luga.voz) * Math.min(1, dt * 14);
    luga.olha += (luga.olhaAlvo - luga.olha) * Math.min(1, dt * 4);
    if (luga.cabeca && (luga.voz > .01 || luga.olha > .01)) { qCab.setFromAxisAngle(EX, luga.voz * .13 - luga.olha * .16).multiply(qAux.setFromAxisAngle(EY, luga.olha * .4 + Math.sin(t * 2.3) * .06 * luga.voz)); luga.cabeca.quaternion.multiply(qCab); }
    animaPapel(dt, t);
    // câmera viva: respira, chega mais perto quando ele fala e na batalha
    const perto = (batalha.ativa ? .05 : 0) + (luga.falando && !luga.ocupado ? .04 : 0);
    recorte.s += (.9 - perto - recorte.s) * Math.min(1, dt * 1.6);
    aplicaRecorte(recorte.s + Math.sin(t * .23) * .012, .5 + Math.sin(t * .17) * .018, .515 + Math.sin(t * .13) * .008);
  }
  animaChico(t);
  // se o PC não der conta, diminui um pouco a resolução; se sobrar, aumenta de volta (antes de desenhar: trocar o tamanho apaga a tela)
  perf.n++; perf.t += real;
  if (perf.t > 3) { const fps = perf.n / perf.t; perf.n = perf.t = 0; const nova = fps < FPS * .75 ? Math.max(ESC_MIN, escala - .1) : fps > FPS * .95 ? Math.min(ESC_MAX, escala + .05) : escala; if (Math.abs(nova - escala) > .01) { escala = nova; renderer.setPixelRatio(escala); } window.__fps = fps; }
  renderer.render(scene, camera);
}
requestAnimationFrame(loop);

let iniciou = false;

// ---------------- conexão com o servidor
let tStatus = 0;
function status(t, ok) { const s = $('status'); s.textContent = t; s.className = ok ? 'ok' : ''; s.style.opacity = 1; clearTimeout(tStatus); tStatus = setTimeout(() => s.style.opacity = 0, ok ? 5000 : 12000); }
function iniciar({ usuario = '', voz = '', teste = false }) {
  if (iniciou) return; iniciou = true; $('inicio').style.display = 'none'; ligaSom();
  try { localStorage.setItem('lugaBatalha', JSON.stringify({ usuario, voz })); } catch { }
  sock = window.io('/batalha');
  sock.on('connect', () => sock.emit('iniciar', { usuario, voz, teste }));
  sock.on('status', (s) => status(s.texto, s.ok)); sock.on('fala', recebeFala); sock.on('batalha', atualizaBatalha);
  sock.on('papel', (p) => { temVoz = !!p.voz; if (!temVoz) status('Esta tela está sem voz (outra tela já está falando)', true); });
  sock.on('disconnect', () => status('Servidor desconectado, tentando de novo…'));
  if (teste) {
    const box = $('testes'); box.style.display = 'flex';
    for (const [txt, cmd, cl] of [['💬 Comentário', 'comentario'], ['🌹 Agrado', 'ag_pequeno'], ['🌹x4 Vários', 'ag_varios'], ['🍩 Médio', 'ag_medio'], ['🦁 Grande', 'ag_grande'], ['👑 Lendário', 'ag_lendario'], ['💃 Pedir dança', 'danca'], ['😒 Fala sozinho', 'monologo'], ['🎧 Chico', 'chico'], ['⚔️ Começar batalha', 'b_inicio', 'b'], ['🗯️ Zoar', 'b_provoca', 'b'], ['👆 Tep tep', 'b_teptep', 'b'], ['😬 Perdendo', 'b_perdendo', 'b'], ['😎 Virou', 'b_ganhando', 'b'], ['🏆 Ganhou', 'b_ganhou', 'b'], ['🐔 Perdeu', 'b_perdeu', 'b']]) { const b = document.createElement('button'); b.textContent = txt; b.className = cl || ''; b.onclick = () => { b.blur(); sock.emit('teste', cmd); }; box.append(b); }
    const x = document.createElement('button'); x.textContent = '🙈'; x.onclick = () => box.classList.toggle('mini'); box.append(x);
  }
}
let salvo = {}; try { salvo = JSON.parse(localStorage.getItem('lugaBatalha') || '{}'); } catch { }
const user = (qs.get('user') || '').replace(/^@/, '').trim();
$('in-user').value = user || salvo.usuario || ''; $('in-voz').value = salvo.voz || '';
$('btn-live').onclick = () => { const usuario = $('in-user').value.replace(/^@/, '').trim(); if (usuario) iniciar({ usuario, voz: $('in-voz').value.trim() }); else $('in-user').focus(); };
$('btn-teste').onclick = () => iniciar({ teste: true, voz: $('in-voz').value.trim() });
if (qs.get('teste') === '1') iniciar({ teste: true }); else if (qs.get('auto') === '1' && user) iniciar({ usuario: user, voz: qs.get('voz') || '' });
addEventListener('pointerdown', ligaSom);
setInterval(() => { if (tocando && performance.now() - desde > 90000) { relata('fala travada: destravando'); luga.falando = chico.falando = tocando = false; proxima(); } }, 5000);
window.__acao = fazAcao; window.__luga = luga; window.__bat = atualizaBatalha;
