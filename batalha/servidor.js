// LUGA EM BATALHA: o Luga em pé na calçada, de frente pra câmera, enfrentando outros criadores nas batalhas do TikTok.
// Projeto separado do jogo do Luga: lê a live (chat, agrados e batalhas), gera a resposta e a voz.
import { randomUUID } from 'crypto';
import { TikTokLiveConnection, WebcastEvent, ControlEvent } from 'tiktok-live-connector';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import * as R from './regras.js';
import { PERSONA, MONOLOGOS, ESPERANDO, AQUECE, CHAMA_DANCA, BATALHA_PRONTA, AGRADO_BATALHA, AGRADO_NORMAL, PRONTAS, OI_PRONTO, CHEGADA, RECUSAS, PERSONA_CHICO, REACOES_CHICO, AGRADECE_CHICO, REBATE_LUGA } from './textos.js';

const E = process.env;
const CHAVES_OPENAI = [E.OPENAI_API_KEY, E.OPENAI_API_KEY_2, E.OPENAI_API_KEY_3].join(',').split(/[\s,;]+/).filter(Boolean);
const OPENAI_MODEL = E.OPENAI_MODEL || 'gpt-4o-mini';
const FISH_API_KEY = E.FISH_API_KEY || '', FISH_MODEL = E.FISH_MODEL || 's2.1-pro-free', FISH_VOICE_ID = E.FISH_VOICE_ID || '';
const VOZ_CHICO = (E.STREAMER_VOICE_ID || E.FISH_VOICE_STREAMER || '').trim();
const EDGE_VOICE = E.EDGE_VOICE || 'pt-BR-AntonioNeural', EULER_API_KEY = E.EULER_API_KEY || '';
const MONOLOGO_SEG = 30;       // segundos de silêncio até ele resmungar sozinho (fora da batalha)
const DANCA_SOZINHO_SEG = 150; // de quanto em quanto tempo ele dança sozinho
const PROVOCA_SEG = 22;        // na batalha: segundos de silêncio até ele provocar o oponente ou chamar o tep tep
const CHICO_A_CADA = 4;        // o Chico comenta a cada N falas do Luga (e o Luga rebate)

const sorteia = (a) => a[Math.floor(Math.random() * a.length)];
const semAcento = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const comeco = (t) => semAcento(t).replace(/[^a-z ]/g, ' ').trim().split(/\s+/).slice(0, 2).join(' ');
const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const juntaNomes = (l) => l.length <= 1 ? l.join('') : l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1];
const nomeRuim = (n) => R.RE_SEXO.test(n) || R.RE_PROVOCA.test(n) || /^(pinto|pica|rola|xota|corno|kid|penis|xana)$/i.test(semAcento(n));
// primeiro nome do perfil, só letras; nome feio ou só com emoji vira um apelido neutro
function limpaNome(n, reserva = 'Criatura') {
  const p = String(n || '').normalize('NFKC').replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/)[0] || '';
  if (p.length < 2 || p.length > 18 || nomeRuim(p) || nomeRuim(String(n || '').replace(/[^\p{L}]/gu, ''))) return reserva;
  return p[0].toUpperCase() + p.slice(1).toLowerCase();
}
// filtro final de TUDO que sai falado (Luga e Chico)
function filtra(t, nomes = []) {
  // o nome da pessoa não passa pelo filtro (tem gente que se chama Rosa)
  t = String(t || ''); nomes = nomes.filter(Boolean); nomes.forEach((n, i) => { t = t.replace(new RegExp('(?<!\\p{L})' + escRe(n) + '(?!\\p{L})', 'gu'), `⟦${i}⟧`); });
  t = t.replace(/\b(volt[ae]|vai|v[áa]) (pra|para|pr[áa]) (a sua |sua )?casa\b/gi, 'pode ir treinando').replace(/\bnovat[oa]\b/gi, 'principiante');
  return R.filtraFala(t).replace(/\b(loteria|bingo|cacha[çc]a|cerveja)\b/gi, 'pescaria')
    .replace(/^["“]|["”]$/g, '').replace(/^\s*(luga|chico)\s*:\s*/i, '').replace(/\s+/g, ' ').trim().replace(/⟦(\d+)⟧/g, (_, i) => nomes[i]);
}
// pequeno até 9 moedas · medio 10–99 · grande 100–999 · lendario 1.000–9.999 · absurdo 10.000+
const nivelPresente = (v) => v >= 10000 ? 'absurdo' : v >= 1000 ? 'lendario' : v >= 100 ? 'grande' : v >= 10 ? 'medio' : 'pequeno';
const entradas = (x) => !x ? [] : Array.isArray(x) ? x.map(e => [String(e.key), e.value]) : Object.entries(x);
const ehEnum = (v, num, nome) => v === num || v === nome || String(v).toUpperCase() === nome;

export function montaBatalha({ app, io: ioTodo }) {
const io = ioTodo.of('/batalha'); // canal só da batalha
const LOGS = [];
const console = { log: (...a) => { const l = a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ').slice(0, 300); LOGS.push(new Date().toISOString().slice(11, 19) + ' ' + l); if (LOGS.length > 200) LOGS.shift(); globalThis.console.log('[batalha]', l); } };
const temTela = () => [...io.sockets.values()].some(x => x.data.iniciou);
const pilhas = {}; // só repete uma frase depois de usar todas
function daPilha(chave, lista) { if (!pilhas[chave]?.length) { const ult = pilhas['u_' + chave]; pilhas[chave] = lista.map((_, k) => k).sort(() => Math.random() - .5); if (pilhas[chave].at(-1) === ult && lista.length > 1) pilhas[chave].unshift(pilhas[chave].pop()); } const k = pilhas[chave].pop(); pilhas['u_' + chave] = k; return lista[k]; }

const audios = new Map(); // vozes geradas, guardadas por 10 minutos
app.get('/batalha/audio/:id', (req, res) => { const a = audios.get(req.params.id); if (!a) return res.status(404).end(); res.set('Content-Type', 'audio/mpeg'); res.set('Cache-Control', 'no-store'); res.send(a.buf); });
setInterval(() => { const t = Date.now() - 10 * 60e3; for (const [k, v] of audios) if (v.t < t) audios.delete(k); }, 60e3);
const guardaAudio = (buf) => { if (!buf) return null; const id = randomUUID(); audios.set(id, { buf, t: Date.now() }); return '/batalha/audio/' + id; };
app.get('/batalha/estado', (_q, res) => res.json({ live: liveUser, conectado: !!live && !conectandoUser, ultimoEvento: new Date(ultimoEvento).toISOString(), telas: io.sockets.size, fila: sessao.fila.length, batalha: estadoBatalha(), ia: CHAVES_OPENAI.length ? 'openai' : 'frases prontas', vozLuga: FISH_API_KEY && FISH_VOICE_ID ? 'fish' : 'microsoft', vozChico: FISH_API_KEY && VOZ_CHICO ? 'fish' : 'microsoft', ultimoErro: sessao.ultimoErro || '', logs: LOGS.slice(-120) }));

// ---------------- inteligência (OpenAI; se uma chave ficar sem crédito, usa a próxima; sem nenhuma, frases prontas)
const pausaChave = new Map();
async function chamaIA(pedido, max = 110, persona = PERSONA) {
  for (const chave of CHAVES_OPENAI) {
    if ((pausaChave.get(chave) || 0) > Date.now()) continue;
    for (const model of [...new Set([OPENAI_MODEL, 'gpt-4o-mini'])]) {
      try {
        const body = { model, messages: [{ role: 'system', content: persona }, { role: 'user', content: pedido }] };
        if (/^gpt-5/.test(model)) body.max_completion_tokens = max * 3; else { body.max_tokens = max; body.temperature = .95; }
        const r = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(bat.ativa ? 7000 : 12000) });
        if (r.status === 404 || r.status === 400) continue;
        if (!r.ok) { const txt = (await r.text()).slice(0, 200); if (r.status === 401 || /insufficient|quota|credit|billing/i.test(txt)) pausaChave.set(chave, Date.now() + 10 * 60e3); console.log('OpenAI', r.status, txt.slice(0, 120)); break; }
        const t = (await r.json()).choices?.[0]?.message?.content?.trim(); if (t) return t;
      } catch (e) { console.log('Erro OpenAI:', e.message); break; }
    }
  }
  return '';
}

// ---------------- BATALHA (o que está rolando agora)
const bat = { ativa: false, id: '', meuId: '', oponentes: [], eu: 0, eles: 0, estado: 'empate', inicio: 0, fimEm: 0, ultimaVirada: 0, ultimaProvoca: 0, avisouFinal: false, falas: [], teste: false, vez: 0 };
const nomeFalado = (n) => limpaNome(n, 'Vizinho'); // nome estranho ou feio: chama de "Vizinho"
const nomesOponentes = () => bat.oponentes.map(o => nomeFalado(o.nome || o.arroba));
function oponenteNome() { return bat.oponentes.length ? juntaNomes([...new Set(bat.oponentes.map(o => nomeFalado(o.nome || o.arroba)))].slice(0, 3)) : 'Vizinho'; }
function estadoBatalha() { return { ativa: bat.ativa, oponente: bat.oponentes.length ? oponenteNome() : '', eu: bat.eu, eles: bat.eles, estado: bat.estado, fimEm: bat.fimEm, agora: Date.now() }; }
function placarTexto() { return bat.estado === 'ganhando' ? 'você está GANHANDO' : bat.estado === 'perdendo' ? 'você está PERDENDO' : 'está empatado'; }
function avisaTelas() { io.emit('batalha', estadoBatalha()); }

function iniciaBatalha({ id, oponentes, fimEm, teste }) {
  if (bat.ativa && bat.id === id) { if (oponentes?.length && !bat.oponentes.length) { bat.oponentes = oponentes; avisaTelas(); } return; }
  if (id && bat.id === id) return; // aviso atrasado de uma batalha que já acabou
  Object.assign(bat, { ativa: true, id: id || 'b' + Date.now(), oponentes: oponentes || [], eu: 0, eles: 0, estado: 'empate', inicio: Date.now(), fimEm: fimEm || Date.now() + 5 * 60e3, ultimaVirada: 0, ultimaProvoca: Date.now(), avisouFinal: false, falas: [], teste: !!teste, vez: 0 });
  console.log('⚔️  BATALHA COMEÇOU contra', oponenteNome(), '| termina em', Math.round((bat.fimEm - Date.now()) / 1000), 's');
  avisaTelas();
  sessao.fila = sessao.fila.filter(i => i.tipo !== 'monologo' && i.tipo !== 'chegada'); // conversa mole sai da frente
  enfileiraBatalha('inicio');
}
function atualizaPlacar(eu, eles) {
  if (!bat.ativa) return;
  bat.eu = eu; bat.eles = eles;
  const novo = eu > eles ? 'ganhando' : eles > eu ? 'perdendo' : 'empate';
  const antes = bat.estado; bat.estado = novo;
  avisaTelas();
  if (novo === antes || novo === 'empate') return;
  // virou o placar: comenta (no máximo uma vez a cada 25 s; nos 10 primeiros segundos não, que é só o começo)
  if (Date.now() - bat.inicio < 10e3 || Date.now() - bat.ultimaVirada < 25e3) return;
  if (sessao.fila.some(i => i.tipo === 'batalha')) return;
  bat.ultimaVirada = Date.now();
  console.log('⚔️  placar virou:', novo, eu, 'x', eles);
  enfileiraBatalha(novo);
}
function terminaBatalha(resultado) {
  if (!bat.ativa) return;
  bat.ativa = false;
  const r = resultado || (bat.eu > bat.eles ? 'ganhou' : bat.eles > bat.eu ? 'perdeu' : 'empate');
  console.log('⚔️  BATALHA ACABOU:', r, bat.eu, 'x', bat.eles);
  sessao.fila = sessao.fila.filter(i => !(i.tipo === 'batalha' && i.sub !== 'inicio')); // falas velhas da batalha não fazem mais sentido
  avisaTelas();
  enfileiraBatalha(r);
}
// vigia: últimos segundos, provocação quando o chat fica quieto, e fim de segurança
setInterval(() => {
  if (!bat.ativa) return;
  const agora = Date.now();
  if (!bat.avisouFinal && bat.fimEm - agora < 25e3 && bat.fimEm - agora > 8e3) { bat.avisouFinal = true; enfileiraBatalha('final'); return; }
  if (agora > bat.fimEm + 20e3) { terminaBatalha(); return; } // o TikTok não mandou o fim: encerra pelo placar
  if (!sessao.ocupado && !sessao.fila.length && !sessao.pendentes && agora - sessao.ultimaFala > PROVOCA_SEG * 1000 && agora - bat.ultimaProvoca > PROVOCA_SEG * 1000 && bat.fimEm - agora > 30e3) {
    bat.ultimaProvoca = agora; enfileiraBatalha(++bat.vez % 3 === 0 ? 'teptep' : 'provoca'); // duas provocações, um tep tep
  }
}, 2000);
// o movimento de cada momento (a tela faz): perdeu = paga a prenda, a dança da galinha
let ultimaFesta = 0;
const ACAO_BATALHA = { inicio: 'encara', provoca: 'aponta', teptep: 'anima', perdendo: 'birra', perdendo2: 'birra', ganhando: 'danca', final: 'anima', ganhou: 'festa', perdeu: 'prenda', empate: 'encara' };
function enfileiraBatalha(sub) {
  if (sub === 'perdendo' && bat.jaPerdendo === bat.id) sub = 'perdendo2';
  if (sub === 'perdendo') bat.jaPerdendo = bat.id;
  enfileira({ tipo: 'batalha', sub, nome: '', foto: '', texto: '', batId: bat.id });
}
function pedidoBatalha(sub) {
  const op = oponenteNome();
  const nao = ` Frases curtinhas e aceleradas, com exclamação, do seu jeito rabugento, engraçado e bem-humorado. Não repita nem imite estas falas que você já disse nesta batalha: ${bat.falas.join(' | ') || 'nenhuma'}. Não peça nada além do tep tep. Não invente números.`;
  switch (sub) {
    case 'inicio': return `Uma BATALHA de live do TikTok acabou de começar: a tela dividiu e do outro lado está ${op}. Fale direto com ${op}, pelo nome, recebendo com uma provocação bem-humorada de velho, e chame o tep tep na telinha. Até 28 palavras.${nao}`;
    case 'provoca': return `Você está no meio da batalha contra ${op} (${placarTexto()}). Faça UMA provocação curtinha, criativa e engraçada direto para ${op}, só sobre a batalha, a pressa, o seu time ou os seus problemas de velho. ${bat.estado === 'perdendo' ? 'Você está atrás: arrume uma desculpa absurda, sem dizer que está ganhando.' : ''} Até 22 palavras.${nao}`;
    case 'teptep': return `Você está no meio da batalha contra ${op} (${placarTexto()}). Convoque o seu público pro tep tep na telinha do seu jeito rabugento e engraçado, zoando a lerdeza do dedo do povo com carinho. Até 20 palavras.${nao}`;
    case 'perdendo': case 'perdendo2': return `${op} está na sua frente na batalha. Reaja indignado e engraçado, com uma desculpa absurda (a culpa nunca é sua), e chame o tep tep na telinha pra virar. Até 24 palavras.${nao}`;
    case 'ganhando': return `Você acabou de passar na frente de ${op} na batalha! Comemore com o seu time e tire uma onda com ${op}. A batalha ainda NÃO acabou. Até 24 palavras.${nao}`;
    case 'final': return `Faltam poucos segundos para acabar a batalha contra ${op} (${placarTexto()}). Fale do nervosismo tentando disfarçar e chame o tep tep na telinha. Até 18 palavras.${nao}`;
    case 'ganhou': return `A batalha contra ${op} ACABOU e VOCÊ GANHOU! Comemore dando o mérito pro dedo rápido do seu time, mande um recado engraçado e respeitoso para ${op} e chame o pessoal pra ficar pra próxima. Até 30 palavras.${nao}`;
    case 'perdeu': return `A batalha contra ${op} acabou e você PERDEU. Dê uma desculpa absurda, dê os parabéns a contragosto para ${op} e avise, morrendo de vergonha, que agora vai pagar a prenda: dançar a dança da galinha. Até 30 palavras.${nao}`;
    case 'empate': return `A batalha contra ${op} acabou EMPATADA. Comente indignado e engraçado, e já chame pra revanche. Até 22 palavras.${nao}`;
  }
  return '';
}
const batalhaPronta = (sub) => daPilha('bp_' + sub, BATALHA_PRONTA[sub] || BATALHA_PRONTA.provoca)(oponenteNome());

// ---------------- o que ele responde
async function respostaIA(it) {
  const n = limpaNome(it.nome), t = it.texto;
  if (it.tipo === 'monologo') return t; // frase pronta: não gasta crédito
  if (it.tipo === 'chegada') return daPilha('chegada', CHEGADA)(n);
  if (it.tipo === 'batalha') return (it.sub !== 'teptep' && it.sub !== 'final' && await chamaIA(pedidoBatalha(it.sub), 110)) || batalhaPronta(it.sub);
  // comentário: primeiro as regras de segurança (resposta pronta), depois a IA
  if (R.RE_CUIDADO.test(t)) return `${n}, agora falando sério: você importa, viu? Procura alguém de confiança ou liga pro CVV, no 188. É de graça, a qualquer hora. Se cuida.`;
  const serio = R.RE_SERIO.test(t), fe = R.RE_FE.test(t);
  const recusa = R.RE_SALVE.test(t) && !serio ? 'salve' : R.RE_POLITICA.test(t) ? 'politica' : R.RE_AMEACA.test(t) ? 'ameaca' : R.RE_PROVOCA.test(t) ? 'provoca' : R.RE_SEXO.test(t) ? 'sexo' : R.RE_REPETE.test(t) ? 'repete' : '';
  if (recusa) return daPilha('rec_' + recusa, RECUSAS[recusa])(n);
  let p = `Comentário de ${n}: "${t}"\n(Responda DIRETAMENTE isso, com sentido e coerência, chamando ${n} pelo nome.)`;
  if (fe) p += '\n(Fala de Deus/fé: responda com respeito e sinceridade, sem piada e sem ironia.)';
  if (serio) p += '\n(ASSUNTO SÉRIO: responda com respeito e carinho de velho do interior, sem piada, sem ironia e sem falar da batalha.)';
  if (it.pedidoDanca) p += it.danca ? '\n(Você VAI dançar agora pra essa pessoa: aceite reclamando.)' : '\n(Você acabou de dançar faz pouco: recuse reclamando do joelho.)';
  if (bat.ativa) p += `\n(AGORA TEM BATALHA rolando contra ${oponenteNome()}; ${placarTexto()}. Responda RÁPIDO, no máximo 16 palavras.${serio || fe ? '' : ' Se combinar, encaixe a batalha ou o oponente na resposta.'})`;
  else p += `\n(Agora NÃO tem batalha: você está esperando adversário.${!serio && !fe && Math.random() < .6 ? ` Depois de responder, anime ${n} em poucas palavras a ficar e esperar a batalha com você, com frase diferente das anteriores.` : ' Desta vez não precisa falar da espera.'} Trate ${n} como gente do seu time.)`;
  if (sessao.recentes.length) p += `\nNão repita estas respostas recentes nem o começo delas: ${sessao.recentes.join(' | ')}`;
  const ia = await chamaIA(p, 100); if (ia) return ia;
  if (R.FALA_DO_M.test(t)) return `É o Chico, ${n}. Gente boa demais. Só não empresta dinheiro pra ele, que ele nunca mais te paga.`;
  if (it.danca) return `Tá bom, ${n}, eu danço. Mas se o joelho reclamar, a culpa é sua.`;
  const oi = /\b(oi|ol[áa]|opa|eae|e a[ií]|bom dia|boa tarde|boa noite|salve)\b/i.test(t);
  return daPilha(oi ? 'oi' : 'pronta', oi ? OI_PRONTO : PRONTAS)(n) + (bat.ativa || serio ? '' : ' ' + daPilha('esperando', ESPERANDO));
}

// ---------------- fila de falas
const sessao = { fila: [], ocupado: false, pendentes: 0, ultimoTocou: 0, ultimaFala: Date.now(), ultimaChegada: 0, ultimaDanca: 0, dancaSozinho: Date.now(), monologos: 0, voz: FISH_VOICE_ID, seguidas: 0, recentes: [], vistos: new Map(), respondidos: new Map(), ultimoErro: '' };
const AGRADECIDO = new Map();
function enfileira(item) {
  const f = sessao.fila; f.push(item);
  // ordem: batalha, agrados (do maior pro menor), depois o chat (só os 6 mais novos)
  const batalha = f.filter(i => i.tipo === 'batalha').slice(-2);
  const pres = f.filter(i => i.tipo === 'presente').sort((a, b) => b.valor - a.valor).slice(0, 8);
  const resto = f.filter(i => i.tipo !== 'presente' && i.tipo !== 'batalha').slice(-6);
  sessao.fila = [...batalha, ...pres, ...resto];
  processa();
}
function proximoDaFila() {
  const f = sessao.fila, tira = (fn) => { const k = f.findIndex(fn); return k >= 0 ? f.splice(k, 1)[0] : null; };
  const ehP = (i) => i.tipo === 'presente';
  const it = tira(i => i.tipo === 'batalha') || (sessao.seguidas >= 3 && tira(i => !ehP(i))) || tira(ehP) || f.shift(); // 3 agradecimentos, depois 1 do chat
  sessao.seguidas = ehP(it) ? sessao.seguidas + 1 : 0;
  return it;
}
async function processa() {
  if (sessao.ocupado || !sessao.fila.length || sessao.pendentes >= 2) return; // no máximo 2 falas esperando na tela
  sessao.ocupado = true;
  const it = proximoDaFila();
  try {
    if (it.tipo === 'chico') await chicoResponde(it);
    else if (it.tipo === 'batalha' && it.batId !== bat.id) { /* fala de uma batalha que já passou */ }
    else await falaDoLuga(it);
  } catch (e) { console.log('Erro na fala:', e.message); }
  sessao.ocupado = false;
  processa();
}
function acaoDe(it) {
  if (it.tipo === 'batalha') return ACAO_BATALHA[it.sub] || null;
  if (it.tipo === 'presente') { if (['lendario', 'absurdo'].includes(it.nivel)) { ultimaFesta = Date.now(); return 'festa'; } return it.nivel === 'grande' ? 'danca' : it.nivel === 'medio' ? 'comemora' : Date.now() - ultimaFesta > 20e3 ? 'contente' : null; }
  return it.danca ? 'danca' : it.acao || null;
}
async function falaDoLuga(it) {
  const estavaEmBatalha = bat.ativa;
  let txt, juntos = null;
  if (it.tipo === 'presente') {
    const lista = (bat.ativa ? AGRADO_BATALHA : AGRADO_NORMAL)[it.nivel];
    juntos = [it];
    if (it.nivel === 'pequeno') for (let k = sessao.fila.length - 1; k >= 0 && juntos.length < 4; k--) { const o = sessao.fila[k]; if (o.tipo === 'presente' && o.nivel === 'pequeno' && !juntos.some(j => j.nome === o.nome)) { juntos.push(o); sessao.fila.splice(k, 1); } } // os pequenos vão juntos numa fala só, com o nome de todo mundo
    for (const j of juntos) AGRADECIDO.set(j.nome, Date.now());
    txt = daPilha('ag_' + bat.ativa + it.nivel, lista)(juntaNomes(juntos.map(j => limpaNome(j.nome))), it.qtd > 1 && it.nivel !== 'pequeno' ? it.qtd + ' de uma vez' : '');
  } else txt = await respostaIA(it);
  // a batalha acabou enquanto a IA pensava: uma provocação atrasada não faz mais sentido
  if (it.tipo === 'batalha' && !['ganhou', 'perdeu', 'empate'].includes(it.sub) && !bat.ativa) return;
  txt = filtra(txt, [...(juntos || [it]).map(j => limpaNome(j.nome, '')), ...nomesOponentes()]).slice(0, 300);
  if (it.tipo === 'comentario') { // o comentário não aparece na tela: a resposta sempre tem o nome da pessoa
    const n = limpaNome(it.nome); if (!new RegExp('(?<!\\p{L})' + escRe(semAcento(n)) + '(?!\\p{L})', 'iu').test(semAcento(txt))) txt = n + ', ' + txt[0].toLowerCase() + txt.slice(1);
    sessao.recentes.push(txt.slice(0, 90)); if (sessao.recentes.length > 5) sessao.recentes.shift();
    sessao.respondidos.set(it.nome, Date.now()); if (sessao.respondidos.size > 500) sessao.respondidos.clear();
  }
  if (it.tipo === 'batalha') { bat.falas.push(txt.slice(0, 120)); if (bat.falas.length > 8) bat.falas.shift(); }
  const acao = acaoDe(it); if (['danca', 'festa', 'prenda'].includes(acao)) sessao.dancaSozinho = Date.now();
  const rapido = estavaEmBatalha || it.tipo === 'batalha', feliz = it.tipo === 'presente' || it.sub === 'ganhou';
  const { audio, qual } = await vozDoLuga(txt, rapido, feliz, it.tipo === 'monologo');
  emite({ tipo: it.tipo, sub: it.sub || null, nome: limpaNome(it.nome, ''), foto: it.foto || '', qtd: it.qtd || 1, presenteImg: it.tipo === 'presente' ? it.giftImg || '' : null,
    pessoas: juntos ? juntos.map(j => ({ nome: String(j.nome).slice(0, 24), foto: j.foto || '' })) : null, resposta: txt, audio, acao, rapido });
  console.log('Luga [' + it.tipo + (it.sub ? ' ' + it.sub : '') + (acao ? ' + ' + acao : '') + ']', it.nome || '', '|', txt.slice(0, 110), '| voz:', qual);
  if (it.tipo === 'presente') { const g = juntos.filter(j => j.valor > 5); if (g.length) await falaChico(daPilha('agrChico', AGRADECE_CHICO)(juntaNomes(g.map(j => limpaNome(j.nome)))), 'agradece', g.map(j => limpaNome(j.nome))); } // o Chico agradece os acima de 5 moedas
  else await contaPraChico(it, txt);
}
function emite(f) { sessao.pendentes++; sessao.ultimaFala = Date.now(); if (sessao.pendentes === 1) sessao.ultimoTocou = Date.now(); io.emit('fala', { id: randomUUID(), batalha: estadoBatalha(), ...f }); }
// chat quieto, fora da batalha: resmunga que está esperando adversário, aquece ou dança
setInterval(() => {
  if (bat.ativa || !temTela() || sessao.ocupado || sessao.fila.length || sessao.pendentes || Date.now() - sessao.ultimaFala < MONOLOGO_SEG * 1000) return;
  if (Date.now() - sessao.dancaSozinho > DANCA_SOZINHO_SEG * 1000) { sessao.dancaSozinho = Date.now(); return enfileira({ tipo: 'monologo', nome: '', texto: daPilha('chamaDanca', CHAMA_DANCA), acao: 'danca' }); }
  if (++sessao.monologos % 4 === 0) enfileira({ tipo: 'monologo', nome: '', texto: daPilha('aquece', AQUECE), acao: 'aquece' });
  else enfileira({ tipo: 'monologo', nome: '', texto: daPilha('mono', MONOLOGOS), acao: Math.random() < .4 ? 'aponta' : null });
}, 4000);
// a tela fechou no meio de uma fala: destrava a fila
setInterval(() => { if (sessao.pendentes > 0 && Date.now() - sessao.ultimoTocou > 45000) { sessao.pendentes = 0; processa(); } }, 5000);

// ---------------- voz
const edges = {};
async function vozEdge(quem, texto, rate, pitch) {
  try {
    if (!edges[quem]) { edges[quem] = new MsEdgeTTS(); await edges[quem].setMetadata(EDGE_VOICE, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3); }
    const { audioStream } = edges[quem].toStream(texto.replace(/[<>&]/g, ' '), { rate, pitch });
    const chunks = [];
    await new Promise((res, rej) => { audioStream.on('data', c => chunks.push(c)); audioStream.on('close', res); audioStream.on('end', res); audioStream.on('error', rej); setTimeout(() => rej(new Error('timeout')), 20000); });
    const buf = Buffer.concat(chunks); if (buf.length < 500) throw new Error('áudio vazio');
    return buf;
  } catch (e) { console.log('Erro voz Microsoft:', e.message); try { edges[quem]?.close(); } catch { } edges[quem] = null; return null; }
}
async function vozFish(texto, voz, tags, velocidade) {
  if (!FISH_API_KEY || !voz) return null;
  const limpo = texto.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '').replace(/\.{2,}|…/g, ',').replace(/([!?])[!?]+/g, '$1').replace(/[~*_#"“”]/g, '');
  const pede = (vel) => fetch('https://api.fish.audio/v1/tts', { method: 'POST', signal: AbortSignal.timeout(25000), headers: { Authorization: `Bearer ${FISH_API_KEY}`, 'Content-Type': 'application/json', model: FISH_MODEL },
    body: JSON.stringify({ text: (tags ? tags + ' ' : '') + limpo, reference_id: voz, format: 'mp3', mp3_bitrate: 64, latency: 'balanced', normalize: true, ...(vel ? { prosody: { speed: vel, volume: 0 } } : {}) }) });
  try {
    let r = await pede(velocidade);
    if (!r.ok && velocidade && r.status >= 400 && r.status < 500 && r.status !== 429) r = await pede(0);
    if (!r.ok) throw new Error('Fish ' + r.status + ' ' + (await r.text()).slice(0, 150));
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length < 500) throw new Error('áudio vazio');
    return buf;
  } catch (e) { console.log('Erro Fish:', e.message); sessao.ultimoErro = e.message; return null; }
}
const cacheVoz = new Map(); // voz dos resmungos prontos: não gera de novo
async function vozDoLuga(txt, rapido, feliz, guardar) {
  const chave = sessao.voz + txt;
  let buf = guardar ? cacheVoz.get(chave) : null, qual = 'guardada';
  if (!buf) { buf = await vozFish(txt, sessao.voz, feliz ? '[excited]' : '', rapido ? 1.13 : 0); qual = 'fish'; if (buf && guardar) cacheVoz.set(chave, buf); } // na batalha a voz sai mais acelerada
  if (!buf) { buf = await vozEdge('luga', txt, rapido ? '+16%' : '-4%', '-14Hz'); qual = 'microsoft'; }
  return { audio: guardaAudio(buf), qual: buf ? qual : 'navegador' };
}

// ---------------- Chico (o streamer da bolinha) e o rebate do Luga
const chico = { desde: 0, ultimas: [], rebates: [], ultimoChat: 0 };
async function falaChico(txt, sub, nomes = []) {
  txt = filtra(txt, [...nomes, ...nomesOponentes()]).replace(/\bk{2,}\b/gi, 'hahaha').replace(/\b(rs){2,}\b/gi, 'hahaha').slice(0, 200); if (!txt) return;
  const ri = /\b(ha\s*){2,}/i.test(txt); // risada de gente
  const buf = await vozFish(txt, VOZ_CHICO, ri ? '[laughing]' : sub === 'agradece' ? '[happy]' : '', 0) || await vozEdge('chico', txt, '+8%', '+6Hz');
  chico.ultimas.push(txt); if (chico.ultimas.length > 6) chico.ultimas.shift();
  emite({ tipo: 'streamer', sub, nome: 'Chico', resposta: txt, audio: guardaAudio(buf) });
  console.log('Chico [' + sub + '] |', txt.slice(0, 110));
}
async function contaPraChico(it, falaLuga) {
  if (it.tipo === 'chegada' || ['teptep', 'final', 'inicio'].includes(it.sub) || R.RE_SERIO.test(it.texto || '') || R.RE_CUIDADO.test(it.texto || '')) return;
  if (++chico.desde < CHICO_A_CADA || sessao.fila.some(i => i.tipo !== 'comentario')) return; // agrado ou lance da batalha esperando: o Chico fica quieto
  chico.desde = 0;
  const usados = chico.ultimas.map(comeco);
  let txt = await chamaIA(`${it.tipo === 'comentario' ? limpaNome(it.nome) + ' comentou: "' + it.texto.slice(0, 140) + '"\n' : ''}O Luga disse: "${falaLuga}"\n${bat.ativa ? `(Estão numa batalha contra ${oponenteNome()}; pro lado do Luga, ${placarTexto()}. Fale rapidinho.)` : '(Agora não tem batalha: estão esperando adversário.)'}\n${chico.ultimas.length ? 'Suas últimas falas (NÃO comece igual a nenhuma): ' + chico.ultimas.join(' / ') + '\n' : ''}Reaja agora, como o Chico, em UMA frase curta.`, 60, PERSONA_CHICO);
  if (!txt || txt.length > 170 || usados.includes(comeco(txt))) txt = daPilha('reacaoChico', REACOES_CHICO);
  await falaChico(txt, 'comenta');
  if (!bat.ativa || Math.random() < .4) await rebateLuga(txt); // na batalha ele nem sempre perde tempo rebatendo
}
async function rebateLuga(falaDoChico) {
  const usados = chico.rebates.map(comeco), rapido = bat.ativa;
  let txt = filtra(await chamaIA(`O Chico (o streamer da bolinha) acabou de dizer: "${falaDoChico}"\nRebata o Chico AGORA, falando direto com ele, do seu jeito rabugento e brincalhão, em UMA frase curta (máx. 18 palavras). Só sobre: os vinte reais que ele te deve, o boné virado pra trás, a máscara que ele não tira, ele estar sentado enquanto você batalha, ele se achar o melhor streamer do mundo. PROIBIDO: família, cabelo, corpo, voz, chamar de burro, mandar calar a boca. É implicância de velho com um moleque querido.\n${chico.rebates.length ? 'NÃO repita a ideia nem o começo destas: ' + chico.rebates.join(' / ') : ''}`, 70));
  if (!txt || txt.length > 200 || usados.includes(comeco(txt))) txt = daPilha('rebate', REBATE_LUGA);
  chico.rebates.push(txt); if (chico.rebates.length > 6) chico.rebates.shift();
  const { audio } = await vozDoLuga(txt, rapido, false, false);
  emite({ tipo: 'rebate', nome: '', resposta: txt, audio, acao: 'olhaChico', rapido });
  console.log('Luga [rebate] |', txt.slice(0, 110));
}
// alguém falou com o Chico no chat: o Luga responde quem ele é e o próprio Chico completa (no máximo 1 vez a cada 90 s)
const paraChico = (t) => R.FALA_DO_M.test(t) && Date.now() - chico.ultimoChat > 90e3 && !['RE_SEXO', 'RE_PROVOCA', 'RE_POLITICA', 'RE_AMEACA', 'RE_CUIDADO', 'RE_REPETE', 'RE_SALVE'].some(k => R[k].test(t));
async function chicoResponde(it) {
  const n = limpaNome(it.nome);
  await falaDoLuga({ ...it, tipo: 'comentario' }); chico.desde = 0;
  const txt = await chamaIA(`${n} falou de você ou com você no chat: "${it.texto.slice(0, 160)}"\nO Luga já respondeu: "${sessao.recentes.at(-1) || ''}"\nResponda ${n} pelo nome, em UMA frase curta (máx. 16 palavras), gente boa.`, 60, PERSONA_CHICO);
  await falaChico(txt || `Tô aqui, ${n}! Eu sou o Chico, o que aguenta esse véio todo dia, hahaha.`, 'chat', [n]);
}

// ---------------- comentários
function chegouComentario(nome, fotoUrl, texto) {
  if (texto.length < 2 || !/[a-zà-ú0-9]/i.test(texto) || /https?:|www\./i.test(texto)) return;
  const k = nome + '|' + texto.toLowerCase(), visto = sessao.vistos.get(k);
  if (visto && Date.now() - visto < 120e3) return; // repetido
  sessao.vistos.set(k, Date.now()); if (sessao.vistos.size > 500) sessao.vistos.clear();
  const cuidado = R.RE_CUIDADO.test(texto); // alguém precisando de ajuda nunca é ignorado
  if (!cuidado && (Date.now() - (sessao.respondidos.get(nome) || 0) < 15000 || sessao.fila.some(i => i.nome === nome && (i.tipo === 'comentario' || i.tipo === 'chico')))) return;
  const it = { tipo: paraChico(texto) ? 'chico' : 'comentario', nome, foto: fotoUrl, texto: texto.slice(0, 150) };
  if (it.tipo === 'chico') chico.ultimoChat = Date.now();
  if (/\bdan[cç]|\brebola/i.test(texto)) { it.pedidoDanca = true; if (Date.now() - sessao.ultimaDanca > 60e3) { it.danca = true; sessao.ultimaDanca = Date.now(); } }
  enfileira(it);
}
function foto(u) {
  return u?.profilePicture?.url?.[0] || u?.profilePicture?.urls?.[0] || u?.avatarThumb?.urlList?.[0] || u?.avatarThumb?.url?.[0] || u?.avatarMedium?.urlList?.[0] || u?.avatarLarge?.urlList?.[0] || u?.profilePictureUrl || '';
}
function nomeDe(d) {
  const u = d.user || {};
  return u.nickname || u.displayId || u.uniqueId || d.nickname || d.uniqueId || '';
}
// o TikTok às vezes entrega a mesma mensagem duas vezes: guarda as já vistas por 2 minutos
const vistosTT = new Map();
function repetido(d, tipo) {
  const u = d.user?.userId || d.user?.uniqueId || '';
  const id = d.common?.msgId && String(d.common.msgId) !== '0' ? tipo + ':' + d.common.msgId : null;
  const chave2 = tipo === 'gift' ? 'gift:' + u + ':' + (d.giftId || '') + ':' + (d.groupId || d.logId || '') + ':' + (d.repeatCount || 1) : null;
  const agora = Date.now();
  if ((id && vistosTT.has(id)) || (chave2 && d.groupId && String(d.groupId) !== '0' && vistosTT.has(chave2))) return true;
  if (id) vistosTT.set(id, agora); if (chave2) vistosTT.set(chave2, agora);
  if (vistosTT.size > 2000) for (const [k, t] of vistosTT) if (agora - t > 120e3) vistosTT.delete(k);
  return false;
}

let live = null, liveUser = '', meuRoomId = '', ultimoEvento = Date.now(), reconTimer = null;
function reconectar(motivo, espera = 15000) {
  if (reconTimer) return;
  const u = liveUser; if (!u) return;
  console.log('Reconectando na live (' + motivo + ') em', espera / 1000, 's');
  io.emit('status', { texto: 'Procurando a live de novo…' });
  reconTimer = setTimeout(() => { reconTimer = null; conexGen++; conectandoUser = ''; try { live?.disconnect(); } catch { } live = null; liveUser = ''; ultimoEvento = Date.now(); conectar(u); }, espera);
}
setInterval(() => { if (!live || !liveUser || conectandoUser || reconTimer || !io.sockets.size) return; const parado = Date.now() - ultimoEvento; if (semSinal && parado > 60e3) reconectar('1 min sem nenhum sinal desde que conectou (sala antiga?)', 1000); else if (parado > 180e3) reconectar('3 min sem sinal da live', 1000); }, 15000);
// ao conectar, o TikTok manda de novo comentários e agrados antigos: ignora
let semSinal = true, semInfoSala = false, pacoteAte = Infinity;
function eventoVelho(d) { if (Date.now() < pacoteAte) return true; let ct = Number(d?.common?.createTime || d?.createTime || 0); if (ct && ct < 1e12) ct *= 1000; return !!ct && Date.now() - ct > 60e3; }

// quem sou eu na batalha: o apresentador cuja sala é a da live conectada (ou cujo @ é o da live)
function souEu(id, user) {
  if (bat.meuId && String(id) === bat.meuId) return true;
  if (user && ((meuRoomId && String(user.roomId) === meuRoomId) || (user.displayId && user.displayId.toLowerCase() === liveUser.toLowerCase()))) { bat.meuId = String(id); return true; }
  return false;
}
function anfitrioes(d) {
  const lista = [];
  for (const [k, v] of entradas(d.anchorsInfo)) { const u = v?.user || {}; lista.push({ id: String(k || u.userId), nome: u.nickName || u.displayId || '', arroba: u.displayId || '', user: u }); }
  return lista;
}
// pontos de cada lado (a sua sala x a maior das outras)
function lePlacar(armies) {
  let eu = null, eles = 0;
  for (const [k, v] of entradas(armies)) {
    const id = String(v?.anchorIdStr || k), pts = Number(v?.hostscore || 0);
    if (souEu(id)) eu = pts; else eles = Math.max(eles, pts);
  }
  return eu === null ? null : { eu, eles };
}
function eventoBatalha(d) {
  const action = d.action, status = d.battleSettings?.status;
  const ids = anfitrioes(d);
  for (const a of ids) souEu(a.id, a.user);
  const oponentes = ids.filter(a => a.id !== bat.meuId).map(a => ({ nome: a.nome, arroba: a.arroba }));
  console.log('Evento de batalha: ação', action, '| status', status, '| apresentadores:', ids.map(a => a.arroba || a.nome).join(', '), '| eu:', bat.meuId || '?');
  const fim = ehEnum(action, 5, 'FINISH') || ehEnum(action, 6, 'LINK_MIC_BATTLE_BATTLE_ACTION_CUT_SHORT') || ehEnum(status, 2, 'BATTLE_FINISHED');
  const saiu = ehEnum(action, 11, 'LEAVE_LINKMIC') || ehEnum(action, 3, 'CANCEL');
  if (fim) {
    let r = null;
    for (const [k, v] of entradas(d.battleResult)) if (souEu(String(v?.userId || k))) r = ehEnum(v.result, 0, 'WIN') ? 'ganhou' : ehEnum(v.result, 1, 'LOSE') ? 'perdeu' : ehEnum(v.result, 2, 'DRAW') ? 'empate' : null;
    const p = lePlacar(d.armies); if (p) { bat.eu = p.eu; bat.eles = p.eles; }
    if (!bat.ativa && bat.id !== d.battleId) { bat.oponentes = oponentes; } // fim de uma batalha que a gente não viu começar
    if (bat.ativa) terminaBatalha(r);
    return;
  }
  if (saiu) { if (bat.ativa) { console.log('Saiu da batalha antes do fim'); bat.ativa = false; avisaTelas(); } return; }
  const comecou = ehEnum(action, 4, 'OPEN') || ehEnum(action, 7, 'ACCEPT') || ehEnum(status, 1, 'BATTLE_STARTED');
  if (comecou && oponentes.length) {
    const s = d.battleSettings || {}, ini = Number(s.startTimeMs || 0), dur = Number(s.duration || 0);
    const fimEm = Number(s.endTimeMs || 0) || (ini && dur ? ini + dur * 1000 : 0) || Date.now() + 5 * 60e3;
    iniciaBatalha({ id: d.battleId, oponentes, fimEm: fimEm > Date.now() ? fimEm : Date.now() + 5 * 60e3 });
    const p = lePlacar(d.armies); if (p) atualizaPlacar(p.eu, p.eles);
  }
}
function eventoPontos(d) {
  const p = lePlacar(d.armies);
  if (!p) return;
  if (!bat.ativa && ehEnum(d.triggerReason, 1, 'SCORE_UPDATE') && bat.id !== d.battleId) iniciaBatalha({ id: d.battleId, oponentes: [], fimEm: Number(d.battleSettings?.endTimeMs || 0) || 0 }); // pontos chegando sem o aviso de começo
  atualizaPlacar(p.eu, p.eles);
  if (ehEnum(d.triggerReason, 2, 'BATTLE_END')) terminaBatalha();
}

function chegouAgrado(nome, fotoUrl, moedas, qtd, giftImg) {
  const valor = moedas * qtd, nivel = nivelPresente(valor);
  console.log('Agrado:', nome, '→', qtd, 'x', moedas, '=', valor, nivel);
  // agrados da mesma pessoa ainda na fila viram um agradecimento só
  const ja = sessao.fila.find(i => i.tipo === 'presente' && i.nome === nome);
  if (ja) { ja.valor += valor; ja.qtd = ja.giftImg === giftImg ? ja.qtd + qtd : 1; ja.nivel = nivelPresente(ja.valor); return; }
  if (nivel === 'pequeno' && Date.now() - (AGRADECIDO.get(nome) || 0) < 45e3) return; // agradecido agora há pouco: não repete
  if (AGRADECIDO.size > 500) AGRADECIDO.clear();
  enfileira({ tipo: 'presente', nome, foto: fotoUrl, texto: '', giftImg, valor, qtd, nivel });
}
let conexGen = 0, retryTimer = null, conectandoUser = '';
async function conectar(usuario) {
  if (!usuario) return;
  if (live && liveUser === usuario && Date.now() - ultimoEvento < 90e3) return;
  if (conectandoUser === usuario) return;
  clearTimeout(retryTimer); retryTimer = null;
  const gen = ++conexGen;
  try { live?.disconnect(); } catch { }
  liveUser = usuario; conectandoUser = usuario;
  const opts = { processInitialData: false, fetchRoomInfoOnConnect: !semInfoSala };
  if (EULER_API_KEY) opts.signApiKey = EULER_API_KEY;
  live = new TikTokLiveConnection(usuario, opts);
  const esta = live;
  const valorDosPresentes = new Map(); // valor de cada agrado (se o TikTok não mandar junto, usa esta lista)
  live.on(WebcastEvent.CHAT, (d) => {
    if (live !== esta || eventoVelho(d) || repetido(d, 'chat')) return;
    const nome = nomeDe(d), texto = String(d.content ?? d.comment ?? '').trim();
    console.log('Comentário:', nome, '→', texto);
    chegouComentario(nome, foto(d.user), texto);
  });
  live.on(WebcastEvent.GIFT, (d) => {
    if (live !== esta || eventoVelho(d)) return;
    const tipoP = d.giftType ?? d.giftDetails?.giftType ?? d.gift?.type;
    if (tipoP === 1 && !d.repeatEnd) return; // sequência ainda em andamento
    if (repetido(d, 'gift')) return;
    const nome = nomeDe(d), gImg = d.giftDetails?.giftImage?.url?.[0] || d.giftDetails?.giftImage?.urlList?.[0] || d.gift?.image?.url_list?.[0] || d.gift?.image?.urlList?.[0] || d.giftPictureUrl || '';
    const qtd = Math.max(1, Number(d.repeatCount || d.comboCount || 1));
    const moedas = Number(d.gift?.diamondCount || d.giftDetails?.diamondCount || d.extendedGiftInfo?.diamond_count || valorDosPresentes.get(String(d.giftId)) || 0) || 1;
    chegouAgrado(nome, foto(d.user), moedas, qtd, gImg ? '/foto?u=' + encodeURIComponent(gImg) : '');
  });
  live.on(WebcastEvent.MEMBER, (d) => {
    if (live !== esta || bat.ativa || Date.now() < pacoteAte || Date.now() - sessao.ultimaChegada < 90e3 || sessao.fila.length || sessao.pendentes) return; // na batalha não dá boas-vindas
    const nome = nomeDe(d); if (!nome || limpaNome(nome, '') === '') return;
    sessao.ultimaChegada = Date.now(); enfileira({ tipo: 'chegada', nome, foto: foto(d.user), texto: '' });
  });
  // BATALHA
  live.on(WebcastEvent.LINK_MIC_BATTLE, (d) => { if (live !== esta) return; try { eventoBatalha(d); } catch (e) { console.log('Erro lendo a batalha:', e.message); } });
  live.on(WebcastEvent.LINK_MIC_ARMIES, (d) => { if (live !== esta) return; try { eventoPontos(d); } catch (e) { console.log('Erro lendo os pontos:', e.message); } });
  const sinal = () => { if (Date.now() < pacoteAte) return; ultimoEvento = Date.now(); semSinal = false; };
  for (const ev of [WebcastEvent.CHAT, WebcastEvent.GIFT, WebcastEvent.MEMBER, WebcastEvent.LIKE, WebcastEvent.ROOM_USER, WebcastEvent.FOLLOW, WebcastEvent.SOCIAL, WebcastEvent.LINK_MIC_ARMIES]) if (ev) live.on(ev, sinal);
  live.on(WebcastEvent.STREAM_END, () => { if (live !== esta) return; console.log('A live terminou'); if (bat.ativa) { bat.ativa = false; avisaTelas(); } reconectar('a live terminou', 20000); });
  live.on(ControlEvent.DISCONNECTED, () => { if (live !== esta) return; console.log('Desconectado da live'); reconectar('conexão caiu', 20000); });
  pacoteAte = Infinity;
  try {
    const st = await Promise.race([live.connect(), new Promise((_, rej) => setTimeout(() => rej(new Error('demorou demais para conectar (40 s)')), 40000))]);
    conectandoUser = ''; pacoteAte = Date.now() + 4000; semSinal = true;
    if (gen !== conexGen) { try { esta.disconnect(); } catch { } return; }
    meuRoomId = String(st?.roomId || esta.roomId || ''); bat.meuId = String(esta.roomInfo?.owner?.id_str || esta.roomInfo?.owner?.id || esta.roomInfo?.owner_user_id || '') || '';
    io.emit('status', { texto: `Conectado na live de @${usuario}`, ok: true });
    // lista de TODOS os agrados da live com o valor de cada um (se o TikTok não mandar o valor junto, usa esta)
    esta.fetchAvailableGifts?.().then((lista) => { const arr = Array.isArray(lista) ? lista : lista?.gifts || lista?.data?.gifts || []; for (const g of arr) if (g?.id) valorDosPresentes.set(String(g.id), Number(g.diamond_count ?? g.diamondCount ?? 0)); console.log('Lista de agrados carregada:', valorDosPresentes.size, 'tipos'); }).catch(e => console.log('Não baixei a lista de agrados:', e.message));
    ultimoEvento = Date.now();
    console.log('Conectado na live', usuario, 'sala', meuRoomId, '| meu id', bat.meuId || '(descubro na batalha)');
  } catch (e) {
    conectandoUser = '';
    try { esta.disconnect(); } catch { }
    if (gen !== conexGen) return;
    console.log('Erro ao conectar:', e.message);
    if (!semInfoSala && !/online|offline/i.test(e.message) && /room ?info/i.test(e.message)) semInfoSala = true;
    sessao.ultimoErro = new Date().toISOString().slice(11, 19) + ' ' + e.message;
    io.emit('status', { texto: `Não consegui conectar em @${usuario} (a live está aberta?). Tentando de novo em 30 s…` });
    live = null; const u = usuario; liveUser = '';
    retryTimer = setTimeout(() => { retryTimer = null; conectar(u); }, 30000);
  }
}

// ---------------- telas do jogo: só UMA tela fala em voz alta (a da transmissão); as outras ficam mudas (sem eco)
let telaVoz = null;
function defineVoz(id) { telaVoz = id; for (const [sid, so] of io.sockets) so.emit('papel', { voz: sid === telaVoz }); }
const TESTE_CHAT = [['maria_lu', 'seu Luga, tá tudo bem?'], ['joaozinho77', 'vô, o senhor vai ganhar essa batalha?'], ['bia_santos', 'boa noite seu Luga'], ['rafa_gamer', 'seu Luga me empresta 10 reais'], ['ana_paula', 'qual seu time seu Luga?'], ['carlos.ff', 'o senhor é bonito seu Luga'], ['duda', 'o senhor já perdeu alguma batalha?'], ['nina', 'quem é esse da bolinha?']];
let kTeste = 0;
io.on('connection', (s) => {
  s.emit('batalha', estadoBatalha());
  s.on('disconnect', () => {
    if (telaVoz !== s.id) return;
    const outras = [...io.sockets.values()].filter(x => x.id !== s.id && x.data.iniciou);
    defineVoz((outras.find(x => !x.data.teste) || outras[0])?.id || null);
  });
  s.on('iniciar', ({ usuario, voz, teste } = {}) => {
    s.data.iniciou = true; s.data.teste = !!teste;
    const atual = telaVoz && io.sockets.get(telaVoz);
    if (!teste || !atual || atual.data.teste) defineVoz(s.id); else s.emit('papel', { voz: false });
    if (voz) sessao.voz = String(voz).trim();
    sessao.pendentes = 0; sessao.ultimaFala = Date.now();
    s.emit('status', { texto: `Voz: ${sessao.voz && FISH_API_KEY ? 'Fish Audio' : 'Microsoft (grátis)'} · Respostas: ${CHAVES_OPENAI.length ? 'IA' : 'frases prontas'}`, ok: true });
    if (!teste && usuario) { if (bat.teste) bat.ativa = false; conectar(String(usuario).replace(/^@/, '').trim()); }
  });
  s.on('tocou', () => { sessao.pendentes = Math.max(0, sessao.pendentes - 1); sessao.ultimoTocou = sessao.ultimaFala = Date.now(); processa(); });
  s.on('log', (t) => console.log('Tela do jogo:', String(t).slice(0, 200)));
  // botões do modo teste (não funcionam com a live ligada, pra nada de teste aparecer na live)
  s.on('teste', (q) => {
    if (!s.data.teste) return;
    if (live && liveUser && Date.now() - ultimoEvento < 90e3) return s.emit('status', { texto: 'A live está ligada: os testes ficam desligados', ok: false });
    if (Date.now() - (s.data.ult || 0) < 500) return; s.data.ult = Date.now();
    const ag = { ag_pequeno: ['bia_santos', 1, 3], ag_medio: ['caio_rei', 30, 1], ag_grande: ['dona_neide', 299, 1], ag_lendario: ['patrao', 2999, 1] }[q];
    if (q === 'comentario') { const [n, t] = TESTE_CHAT[kTeste++ % TESTE_CHAT.length]; sessao.vistos.clear(); sessao.respondidos.clear(); chegouComentario(n, '', t); }
    else if (ag) { AGRADECIDO.clear(); chegouAgrado(ag[0], '', ag[1], ag[2], ''); }
    else if (q === 'ag_varios') { AGRADECIDO.clear(); for (const n of ['ana_paula', 'bruno.s', 'carla22', 'davi_lima']) chegouAgrado(n, '', 1, 1, ''); }
    else if (q === 'danca') { sessao.ultimaDanca = 0; sessao.vistos.clear(); chegouComentario('dudinha', '', 'dança aí seu Luga!'); }
    else if (q === 'monologo') enfileira({ tipo: 'monologo', nome: '', texto: daPilha('mono', MONOLOGOS) });
    else if (q === 'chico') { chico.desde = CHICO_A_CADA; enfileira({ tipo: 'monologo', nome: '', texto: daPilha('mono', MONOLOGOS) }); }
    else if (q === 'b_inicio') { bat.meuId = 'eu'; iniciaBatalha({ id: 't' + Date.now(), oponentes: [{ nome: 'Rainha do Pix', arroba: 'rainha' }], teste: true }); }
    else if (!bat.ativa || !bat.teste) s.emit('status', { texto: 'Aperte "Começar batalha" primeiro', ok: false });
    else if (q === 'b_perdendo') { bat.inicio = bat.ultimaVirada = 0; atualizaPlacar(bat.eu, Math.max(bat.eu, bat.eles) + 350); }
    else if (q === 'b_ganhando') { bat.inicio = bat.ultimaVirada = 0; atualizaPlacar(Math.max(bat.eu, bat.eles) + 500, bat.eles); }
    else if (q === 'b_provoca') enfileiraBatalha('provoca');
    else if (q === 'b_teptep') enfileiraBatalha('teptep');
    else if (q === 'b_ganhou') { bat.eu = bat.eles + 100; terminaBatalha('ganhou'); }
    else if (q === 'b_perdeu') { bat.eles = bat.eu + 100; terminaBatalha('perdeu'); }
  });
});
return { eventoBatalha, eventoPontos, chegouComentario, chegouAgrado, bat, sessao, fingeLive: (u, sala) => { liveUser = u; meuRoomId = sala; } }; // pros testes automáticos
}
