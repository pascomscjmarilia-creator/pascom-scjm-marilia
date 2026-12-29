// ============================================================
// PAINEL DA PASCOM — Paróquia Sagrado Coração de Jesus (Marília/SP)
// Gerado a partir do painel da paróquia: só a aba "Agentes Pascom" (novos e ativos), com fotos, fichas e status.
// Lê e grava na planilha SÓ DA PASCOM (Pascom_Cadastros_e_Atas).
// ============================================================
const CONFIG = {
  CLIENT_ID: '172692599350-9ssc0ir4r4j4rtn3v7ksd5i6un41damc.apps.googleusercontent.com',

  // Planilha só da Pascom: aba ÚNICA "Agentes" (A–V), novos e ativos juntos.
  // A sub-aba do painel vem do Status: Novo / Em contato → "Novos agentes"; Ativo / Afastado / Inativo → "Agentes ativos" (unificação 28/11/2026).
  AGENTES_RANGE: 'Agentes!A2:V',
  AGENTES_ABA: 'Agentes',
  AGENTES_SHEET_ID: '1x3Tq-t8P4QSgpAMVzGKcLpaYDlEyngv9Dzbz5fQpLyw',

  // Escalas (mesma planilha), aba "Escalas": A Data · B Horário · C Função · D Responsável · E WhatsApp · F Observação
  ESCALAS_RANGE: 'Escalas!A2:F',
  ESCALAS_ABA: 'Escalas',
  // Calendário (mesma planilha), aba "Calendario": A Data · B Atividade · C Horário · D Local
  CALENDARIO_RANGE: 'Calendario!A2:D',
  ESCALAS_FUNCAO: 'Datashow',

  SHEET_ID: '1x3Tq-t8P4QSgpAMVzGKcLpaYDlEyngv9Dzbz5fQpLyw', // valor padrão das leituras (as funções do painel antigo usam CONFIG.SHEET_ID quando não recebem outra planilha)
  EXTRAS_ABA: 'Agentes', // só para o texto padrão das mensagens de erro

  // Foto do agente: a foto maior (800 px) vai para o Drive pelo n8n, que confere o login Google antes de guardar
  WEBHOOK_AGENTES_FOTO: 'https://paroquia-scjm-n8n-paroquia.ndjgby.easypanel.host/webhook/agentes-foto',

  // QUEM ENTRA no painel: aba "Acesso_Painel" da planilha (E-mail | Nome | Pode enviar foto | Ativo | Observação).
  // Para incluir alguém: nova linha na aba + compartilhar a planilha com a pessoa. Para tirar: Ativo = Não (e tirar o compartilhamento).
  // A segurança de verdade é o compartilhamento da planilha no Google; a aba é a lista que a coordenação controla sem mexer em código.
  ACESSO_RANGE: 'Acesso_Painel!A:E',
  // Contas de RESERVA: entram mesmo se a aba sumir ou não puder ser lida (para ninguém ficar trancado para fora).
  // Só ficam de fora se estiverem na aba com Ativo = Não.
  ALLOWED_EMAILS: ['pascomscjmarilia@gmail.com'],
};
// ============================================================

let accessToken = null;
let clienteGoogle = null; // guardado para renovar o login sem perder o rascunho da nova escala
let linhasAgentes = [];
let grupoAgentes = 'novos'; // sub-aba aberta: 'novos' | 'ativos'

const el = (id) => document.getElementById(id);

function mostrarErroLogin(msg) {
  const erro = el('loginErro');
  erro.textContent = msg;
  erro.hidden = false;
}

function iniciarBotaoGoogle(tentativas) {
  tentativas = tentativas || 0;
  if (!window.google || !window.google.accounts) {
    // O script do Google carrega em paralelo (async) e pode ainda não ter chegado — tenta de novo por alguns segundos.
    if (tentativas < 20) { setTimeout(() => iniciarBotaoGoogle(tentativas + 1), 200); return; }
    mostrarErroLogin('Não foi possível carregar o login do Google. Verifique sua conexão com a internet e recarregue a página.');
    return;
  }
  try {
    const tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.CLIENT_ID,
      // spreadsheets (não .readonly): o painel grava o status e a foto dos agentes.
      scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/userinfo.email',
      callback: async (resp) => {
        if (resp.error) { mostrarErroLogin('Não foi possível entrar com essa conta Google (' + resp.error + ').'); return; }
        accessToken = resp.access_token;
        await handleLoginSucesso();
      },
    });
    clienteGoogle = tokenClient;
    const btn = document.createElement('button');
    btn.textContent = 'Entrar com Google';
    btn.className = 'btn-google';
    btn.style.cssText = 'background:#fff;border:1px solid #ccc;padding:10px 20px;border-radius:6px;cursor:pointer;font-size:0.95rem;font-weight:600;color:#3c4043;';
    btn.onclick = () => { el('loginErro').hidden = true; tokenClient.requestAccessToken(); };
    el('googleBtn').innerHTML = '';
    el('googleBtn').appendChild(btn);
  } catch (e) {
    mostrarErroLogin('Erro ao iniciar o login do Google: ' + e.message);
  }
}

async function handleLoginSucesso() {
  try {
    const resp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + accessToken } });
    const perfil = await resp.json();
    const email = (perfil.email || '').toLowerCase();
    const acesso = await verificarAcesso(email);
    if (!acesso.ok) {
      mostrarErroLogin(acesso.mensagem);
      accessToken = null;
      return;
    }
    el('userEmail').textContent = email;
    el('userBox').hidden = false;
    el('loginScreen').hidden = true;
    el('appScreen').hidden = false;
    await carregarAgentes();
    await carregarEscalas();
    await carregarCalendario();
  } catch (e) {
    mostrarErroLogin('Erro ao verificar sua conta. Tente novamente.');
  }
}

// Lê a aba Acesso_Painel e decide se a conta entra. Ativo em branco = Sim.
function decidirAcesso(email, linhas, erroLeitura) {
  const reserva = CONFIG.ALLOWED_EMAILS.map(e => e.toLowerCase()).includes(email);
  if (erroLeitura) {
    if (reserva) return { ok: true };
    if (erroLeitura === 'SEM_PERMISSAO') return { ok: false, mensagem: 'A conta "' + email + '" ainda não tem acesso à planilha da Pascom. Peça à coordenação para compartilhar a planilha com este e-mail.' };
    return { ok: false, mensagem: 'Não foi possível conferir a lista de acesso (aba "Acesso_Painel"). Tente de novo em instantes ou fale com a coordenação.' };
  }
  const nc = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  const cab = (linhas[0] || []).map(nc);
  const iEmail = cab.findIndex(c => /mail/.test(c));
  const iAtivo = cab.findIndex(c => /^ativ/.test(c));
  const linha = linhas.slice(1).find(l => nc(l[iEmail >= 0 ? iEmail : 0]) === email);
  if (linha) {
    const ativo = iAtivo >= 0 ? nc(linha[iAtivo]) : '';
    if (/^n(ao)?$/.test(ativo)) return { ok: false, mensagem: 'O acesso da conta "' + email + '" está desativado. Fale com a coordenação da Pascom.' };
    return { ok: true };
  }
  if (reserva) return { ok: true };
  return { ok: false, mensagem: 'Conta "' + email + '" não autorizada para este painel. Peça à coordenação para incluir o seu e-mail na lista de acesso.' };
}

async function verificarAcesso(email) {
  try {
    return decidirAcesso(email, await buscarValoresSheet(CONFIG.ACESSO_RANGE), null);
  } catch (e) {
    return decidirAcesso(email, [], e.message === 'SEM_PERMISSAO' ? 'SEM_PERMISSAO' : 'ERRO');
  }
}

async function buscarValoresSheet(range, sheetId) {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId || CONFIG.SHEET_ID}/values/${encodeURIComponent(range)}`;
  const resp = await fetch(url, { headers: { Authorization: 'Bearer ' + accessToken } });
  if (resp.status === 403) throw new Error('SEM_PERMISSAO');
  if (!resp.ok) throw new Error('STATUS_' + resp.status);
  const data = await resp.json();
  return data.values || [];
}

function sair() {
  if (rascunhoComNomes() && !confirm('A nova escala ainda não foi salva. Sair mesmo assim e perder o rascunho?')) return;
  if (calMudou() && !confirm('As mudanças no calendário não foram salvas. Sair mesmo assim?')) return;
  fecharEdicaoCal();
  linhasCal = [];
  el('tabelaCalCorpo').innerHTML = '';
  rascunhoEscala = [];
  renderizarRascunho();
  el('listaPessoas').innerHTML = '';
  el('novaInicio').value = ''; el('novaFim').value = '';
  el('statusMsgNova').textContent = '';
  el('btnEntrarDeNovo').hidden = true;
  trocarSubEscala('atual');
  if (accessToken && window.google && google.accounts) { google.accounts.oauth2.revoke(accessToken, () => {}); }
  accessToken = null;
  linhasAgentes = [];
  linhasEscala = [];
  el('tabelaEscalaCorpo').innerHTML = '';
  trocarAbaPrincipal('agentes');
  grupoAgentes = 'novos';
  el('userBox').hidden = true;
  el('appScreen').hidden = true;
  el('loginScreen').hidden = false;
}

// ---------- Funções auxiliares (copiadas do painel da paróquia) ----------
const CHATWOOT_CONVERSAS = 'https://paroquia-scjm-chatwoot.ndjgby.easypanel.host/app/accounts/1/conversations/';
// Traduz o erro do Google Sheets numa mensagem que diz o que fazer (em vez de um "tente novamente" genérico).
function mensagemErroGravacao(err, aba, planilha) {
  aba = aba || CONFIG.EXTRAS_ABA;
  planilha = planilha || 'planilha de dados da paróquia';
  const s = err && err.status;
  if (s === 401) return 'Sua sessão do Google expirou. Clique em "Sair" (canto superior direito), entre de novo e tente outra vez.';
  if (s === 403) return 'Sua conta Google não tem permissão para EDITAR a ' + planilha + ' (só para ver). Peça para compartilhá-la com você como Editor e tente de novo.';
  if (s === 400 || s === 404) return 'Não encontrei a aba "' + aba + '" na ' + planilha + '. Confira se o nome da aba está exatamente assim.';
  if (s === 429) return 'O Google está limitando os acessos neste momento. Aguarde 1 minuto e tente de novo.';
  if (s) return 'O Google recusou a gravação (código ' + s + '). Tente novamente em instantes; se continuar, avise a equipe técnica.';
  return 'Sem conexão com o Google. Confira a internet e tente novamente.';
}

// Deixa só os dígitos: "5514997222096@s.whatsapp.net" ou "(14) 99722-2096" -> só números.
// Usado em todas as abas, então a exibição e a busca por número ficam iguais.
function limparNumero(numero) {
  // Instagram/Facebook não têm telefone: a conversa é identificada por "ig_NN" / "fb_NN" (ou "Instagram (ig_NN)") — mantém esse código inteiro.
  const social = String(numero || '').toLowerCase().match(/\b(ig|fb)_\d+\b/);
  if (social) return social[0];
  return String(numero || '').replace('@s.whatsapp.net', '').replace(/\D/g, '');
}

function linkWhatsApp(numero) {
  // Instagram/Facebook: o link abre a conversa no Chatwoot, onde a secretaria responde
  const social = String(numero || '').match(/^(ig|fb)_(\d+)$/);
  if (social) return CHATWOOT_CONVERSAS + social[2];
  const digits = limparNumero(numero);
  // Número digitado sem o código do país (10 ou 11 dígitos, ex.: 14997222096) -> acrescenta 55 para o link abrir
  const comPais = (digits.length === 10 || digits.length === 11) ? '55' + digits : digits;
  return comPais ? `https://wa.me/${comPais}` : '';
}

// "23/09/2026 18:05" -> número para ordenar. Sem data legível, vai para o fim da lista.
function valorDataHora(s) {
  const m = String(s || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\D+(\d{1,2}):(\d{2}))?/);
  if (!m) return -Infinity;
  return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0)).getTime();
}

function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function escapeAttr(s) {
  return String(s).replace(/"/g, '&quot;');
}

// ---------- Agentes da Pascom (cadastros feitos pelo formulário agente-pascom-novo.html) ----------
// Colunas da aba: A Data/Hora · B Nome Completo · C Nome Abreviado · D Nascimento · E Crismado(a) · F WhatsApp ·
// G E-mail · H Participa de Pastoral/Grupo · I Qual Pastoral/Grupo · J Status (Novo · Em contato · Ativo) ·
// K Situação na Pascom (Novo agente · Já é agente) · L Agente desde (mm/aaaa) · M Foto (miniatura JPEG em data URL) · N Foto (link do Drive)

// Só aceita como foto um JPEG em data URL (é o que o formulário grava); qualquer outra coisa na célula é ignorada.
function fotoMiniaturaSegura(v) {
  const s = String(v || '').trim();
  return /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s) ? s : '';
}
// Etiqueta da situação: "🆕 Novo agente" ou "⭐ Já é agente · desde 03/2023" (cadastros antigos, sem a informação, não mostram nada).
function situacaoAgenteInfo(l) {
  const s = norm(l.situacao);
  if (s === 'ja e agente') return { classe: 'ja', rotulo: '⭐ Já é agente', detalhe: l.desde ? 'desde ' + l.desde : '', texto: '⭐ Já é agente' + (l.desde ? ' · desde ' + l.desde : '') };
  if (s === 'novo agente') return { classe: 'novo', rotulo: '🆕 Novo agente', detalhe: '', texto: '🆕 Novo agente' };
  return null;
}
function htmlSeloAgente(l) {
  const i = situacaoAgenteInfo(l);
  return i ? `<span class="selo-agente ${i.classe}">${escapeHtml(i.rotulo)}${i.detalhe ? `<small>${escapeHtml(i.detalhe)}</small>` : ''}</span>` : '';
}
function htmlAvatarAgente(l) {
  const nome = escapeAttr(l.apelido || l.nome);
  return l.foto
    ? `<img class="ag-foto-mini" src="${escapeAttr(l.foto)}" alt="Foto de ${nome}" title="Toque para ampliar" data-acao="foto" data-linha="${l.linha}" loading="lazy">`
    : `<button type="button" class="ag-foto-vazia no-print" title="Sem foto — toque para adicionar" aria-label="Adicionar foto de ${nome}" data-acao="foto-nova" data-linha="${l.linha}">📷</button>`;
}
// Foto ampliada (sem biblioteca): fundo escuro; toque em qualquer lugar ou Esc para fechar.
function abrirFotoAgente(linhaNumero) {
  const l = linhasAgentes.find(x => x.linha === linhaNumero);
  if (!l || !l.foto) return;
  const fundo = document.createElement('div');
  fundo.id = 'lightboxFotoAgente';
  fundo.setAttribute('role', 'dialog'); fundo.setAttribute('aria-label', 'Foto de ' + (l.apelido || l.nome));
  fundo.innerHTML = `<figure><img src="${escapeAttr(l.foto)}" alt="Foto de ${escapeAttr(l.apelido || l.nome)}"><figcaption><strong>${escapeHtml(l.apelido || l.nome)}</strong>${l.apelido && l.nome ? '<br>' + escapeHtml(l.nome) : ''}${situacaoAgenteInfo(l) ? '<br>' + escapeHtml(situacaoAgenteInfo(l).texto) : ''}${l.fotoLink ? `<br><a href="${escapeAttr(l.fotoLink)}" target="_blank" rel="noopener">Abrir foto maior (Drive)</a>` : ''}<div class="lb-acoes"><button type="button" data-lb="trocar">📷 Trocar foto</button><button type="button" data-lb="remover">🗑️ Remover foto</button></div></figcaption></figure>`;
  const fechar = () => { fundo.remove(); document.removeEventListener('keydown', aoTecla); };
  const aoTecla = (e) => { if (e.key === 'Escape') fechar(); };
  fundo.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-lb]');
    if (b) { fechar(); if (b.dataset.lb === 'trocar') abrirModalFotoAgente(linhaNumero); else removerFotoAgente(linhaNumero); return; }
    if (e.target.tagName !== 'A') fechar();
  });
  document.addEventListener('keydown', aoTecla);
  document.body.appendChild(fundo);
}

// ---------- Foto do agente enviada pelo painel (mesmo caminho da Lojinha) ----------
// O arquivo é reduzido aqui no navegador; a miniatura (300x300) vai direto para a célula M da planilha (com o login Google do painel) e a foto maior (800 px)
// vai para o Drive pelo n8n (que confere o login Google antes de guardar) — o link fica na célula N. Se a cópia no Drive falhar, a miniatura continua valendo.
async function lerImagemAgente(arquivo) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(arquivo, { imageOrientation: 'from-image' }); } catch (e) { /* tenta pelo <img> */ }
  }
  return new Promise((ok, falha) => {
    const url = URL.createObjectURL(arquivo); const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); ok(img); };
    img.onerror = () => { URL.revokeObjectURL(url); falha(new Error('Não consegui abrir essa imagem. Tente outra foto (JPG ou PNG).')); };
    img.src = url;
  });
}
function jpegAgente(img, largura, altura, rec, maxChars) {
  const c = document.createElement('canvas'); c.width = largura; c.height = altura;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, largura, altura);
  x.drawImage(img, rec.sx, rec.sy, rec.sw, rec.sh, 0, 0, largura, altura);
  let q = 0.82, url = c.toDataURL('image/jpeg', q);
  while (url.length > maxChars && q > 0.35) { q -= 0.08; url = c.toDataURL('image/jpeg', q); }
  return url;
}
async function prepararFotoAgente(arquivo) {
  if (!/^image\//.test(arquivo.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(arquivo.name || '')) throw new Error('Esse arquivo não parece uma foto. Escolha uma imagem (JPG ou PNG).');
  if (arquivo.size > 30 * 1024 * 1024) throw new Error('A foto é grande demais. Escolha uma menor.');
  const img = await lerImagemAgente(arquivo);
  const w = img.width || img.naturalWidth, h = img.height || img.naturalHeight;
  if (!w || !h) throw new Error('Não consegui abrir essa imagem. Tente outra foto (JPG ou PNG).');
  const lado = Math.min(w, h);
  const miniatura = jpegAgente(img, 300, 300, { sx: Math.round((w - lado) / 2), sy: Math.round((h - lado) / 2), sw: lado, sh: lado }, 44000);
  const f = Math.min(1, 800 / Math.max(w, h));
  const grande = jpegAgente(img, Math.round(w * f), Math.round(h * f), { sx: 0, sy: 0, sw: w, sh: h }, 560000);
  if (img.close) img.close();
  return { miniatura, grandeBase64: grande.split(',')[1] };
}
async function enviarFotoAgenteDrive(grandeBase64, nome) {
  let resp;
  try {
    resp = await fetch(CONFIG.WEBHOOK_AGENTES_FOTO, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: accessToken, nome, mime: 'image/jpeg', base64: grandeBase64 }) });
  } catch (e) { throw new Error('sem conexão com o n8n'); }
  let dados = {}; try { dados = await resp.json(); } catch (e) { /* sem JSON */ }
  if (!dados.sucesso || !/^https:\/\/drive\.google\.com\//.test(String(dados.url || ''))) throw new Error(dados.mensagem || 'o n8n não guardou a foto');
  return dados.url;
}
async function gravarFotoAgenteNaPlanilha(linhaNumero, miniatura, link) {
  const l = linhasAgentes.find(x => x.linha === linhaNumero);
  if (!l) throw new Error('cadastro não encontrado');
  const cols = 'M', colf = 'N'; // aba única "Agentes": Foto em M e Foto (link) em N
  const resp = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${CONFIG.AGENTES_SHEET_ID}/values:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ valueInputOption: 'RAW', data: [{ range: `${l.aba}!${cols}${l.linhaReal}:${colf}${l.linhaReal}`, values: [[miniatura, link]] }] }),
  });
  if (!resp.ok) { const err = new Error('status ' + resp.status); err.status = resp.status; throw err; }
}
function abrirModalFotoAgente(linhaNumero) {
  const l = linhasAgentes.find(x => x.linha === linhaNumero);
  if (!l) return;
  const antigo = document.getElementById('modalFotoAgente'); if (antigo) antigo.remove();
  const nome = l.apelido || l.nome;
  const fundo = document.createElement('div');
  fundo.id = 'modalFotoAgente'; fundo.className = 'modal-foto-agente no-print';
  fundo.setAttribute('role', 'dialog'); fundo.setAttribute('aria-label', 'Foto de ' + nome);
  fundo.innerHTML = `<div class="mfa-caixa">
    <h3>📷 Foto de ${escapeHtml(nome)}</h3>
    <p class="mfa-dica">Escolha uma foto de rosto, com boa luz. Ela aparece para os outros agentes reconhecerem a pessoa.</p>
    <div class="mfa-previa" id="mfaPrevia">${l.foto ? `<img src="${escapeAttr(l.foto)}" alt="">` : '<span>👤</span>'}</div>
    <p><input type="file" id="mfaArquivo" accept="image/*"></p>
    <p class="mfa-msg" id="mfaMsg" role="status"></p>
    <div class="mfa-botoes"><button type="button" class="btn-acao btn-resolver" id="mfaSalvar" disabled>Salvar foto</button><button type="button" class="btn-acao btn-editar" id="mfaCancelar">Cancelar</button></div>
  </div>`;
  document.body.appendChild(fundo);
  let pronto = null;
  const msg = (t, erro) => { const m = document.getElementById('mfaMsg'); m.textContent = t || ''; m.className = 'mfa-msg' + (erro ? ' erro' : ''); };
  const fechar = () => { fundo.remove(); };
  fundo.addEventListener('click', (e) => { if (e.target === fundo) fechar(); });
  document.getElementById('mfaCancelar').addEventListener('click', fechar);
  document.getElementById('mfaArquivo').addEventListener('change', async (e) => {
    const arq = e.target.files && e.target.files[0]; pronto = null; document.getElementById('mfaSalvar').disabled = true;
    if (!arq) return;
    msg('Preparando a foto…');
    try {
      pronto = await prepararFotoAgente(arq);
      document.getElementById('mfaPrevia').innerHTML = `<img src="${escapeAttr(pronto.miniatura)}" alt="Prévia">`;
      msg('Foto pronta. Toque em "Salvar foto".'); document.getElementById('mfaSalvar').disabled = false;
    } catch (err) { console.error(err); msg(err.message || 'Não consegui ler essa foto.', true); }
  });
  document.getElementById('mfaSalvar').addEventListener('click', async () => {
    if (!pronto) return;
    const botao = document.getElementById('mfaSalvar'); botao.disabled = true;
    let link = '', avisoDrive = '';
    try {
      msg('Enviando a foto para o Drive…');
      try { link = await enviarFotoAgenteDrive(pronto.grandeBase64, nome); }
      catch (e) { console.error('Drive:', e); avisoDrive = ' (A cópia maior no Drive não foi enviada, mas a foto já aparece no painel.)'; }
      msg('Salvando na planilha…');
      await gravarFotoAgenteNaPlanilha(linhaNumero, pronto.miniatura, link);
      msg('✅ Foto salva.' + avisoDrive);
      await carregarAgentes();
      setTimeout(fechar, avisoDrive ? 2500 : 900);
    } catch (err) {
      console.error(err); botao.disabled = false;
      msg(err.status ? mensagemErroGravacao(err, CONFIG.AGENTES_ABA, 'planilha Pascom_Cadastros_e_Atas') : (err.message || 'Não foi possível salvar a foto.'), true);
    }
  });
}
async function removerFotoAgente(linhaNumero) {
  const l = linhasAgentes.find(x => x.linha === linhaNumero);
  if (!l || !confirm('Remover a foto de ' + (l.apelido || l.nome) + ' do painel? (A cópia que está no Drive não é apagada.)')) return;
  try { await gravarFotoAgenteNaPlanilha(linhaNumero, '', ''); await carregarAgentes(); }
  catch (e) { alert(mensagemErroGravacao(e, CONFIG.AGENTES_ABA, 'planilha Pascom_Cadastros_e_Atas')); }
}

// "linha" é a CHAVE única do cadastro no painel (= número da linha na aba "Agentes"; "linhaReal" é o mesmo número, usado nas gravações).
// O GRUPO vem do Status: Novo / Em contato → 'novos'; Ativo / Afastado / Inativo (ou outro) → 'ativos'. Promover alguém = trocar o Status.
const STATUS_NOVOS = ['novo', 'em contato'];
function lerAgente(row, idx) {
  const status = (row[9] || '').trim() || 'Novo';
  const grupo = STATUS_NOVOS.includes(norm(status)) ? 'novos' : 'ativos';
  return {
    grupo, aba: CONFIG.AGENTES_ABA, linhaReal: idx + 2, linha: idx + 2, ordem: idx,
    data: row[0] || '', nome: row[1] || '', apelido: row[2] || '', nascimento: row[3] || '', crisma: row[4] || '',
    whatsapp: limparNumero(row[5]), email: row[6] || '', participa: row[7] || '', qual: row[8] || '',
    status, origem: (row[10] || '').trim(), situacao: grupo === 'ativos' ? 'Já é agente' : 'Novo agente', desde: (row[11] || '').trim(),
    foto: fotoMiniaturaSegura(row[12]),
    fotoLink: /^https:\/\/drive\.google\.com\//.test(String(row[13] || '').trim()) ? String(row[13]).trim() : '',
    comunidade: row[14] || '', areas: row[15] || '', experiencia: row[16] || '', motivacao: row[17] || '', confirmouEncontro: row[18] || '',
    formar: row[19] || '', funcao: row[20] || '', atualizadoEm: row[21] || '',
    atuaEm: '', disponibilidade: '', equipamentos: '', camiseta: '',
  };
}

async function carregarAgentes() {
  const statusMsg = el('statusMsgAgentes');
  statusMsg.textContent = 'Carregando cadastros...';

  try {
    const valores = await buscarValoresSheet(CONFIG.AGENTES_RANGE, CONFIG.AGENTES_SHEET_ID);
    linhasAgentes = valores.map(lerAgente).filter(l => l.nome || l.apelido);
    renderizarAgentes();
  } catch (e) {
    statusMsg.textContent = e.message === 'SEM_PERMISSAO'
      ? 'Sua conta Google não tem permissão de acesso a esta planilha. Peça para compartilhá-la com você.'
      : e.message === 'STATUS_400'
        ? 'A aba "' + CONFIG.AGENTES_ABA + '" ainda não existe na planilha Pascom_Cadastros_e_Atas. Crie a aba (veja as instruções) e clique em Atualizar.'
        : 'Erro ao carregar os cadastros.';
  }
}

// Sub-abas "Novos agentes" / "Agentes ativos": cada uma mostra só o seu grupo, com a sua contagem e os seus status.
function trocarGrupoAgentes(grupo) {
  grupoAgentes = grupo === 'ativos' ? 'ativos' : 'novos';
  const filtro = el('filtroStatusAgentes'); filtro.value = '';
  filtro.innerHTML = grupoAgentes === 'ativos'
    ? '<option value="">Todos os status</option><option value="Ativo">Ativo</option><option value="Afastado">Afastado</option><option value="Inativo">Inativo</option>'
    : '<option value="">Todos os status</option><option value="Novo">Novo</option><option value="Em contato">Em contato</option>';
  renderizarAgentes();
}

// Linhas "rótulo: valor" que aparecem em "Ver dados" (só o que foi preenchido)
function dadosExtrasAgente(l) {
  // aba única: mostra tudo o que estiver preenchido, venha de qual formulário vier
  const campos = [['Comunidade', l.comunidade], ['Função atual', l.funcao], ['Pode ajudar a formar novos', l.formar], ['Áreas de interesse', l.areas], ['Experiência anterior', l.experiencia],
    ['Por que quer ser agente', l.motivacao], ['Confirmou o 1º encontro', l.confirmouEncontro], ['Origem do cadastro', l.origem]];
  return campos.filter(([, v]) => String(v || '').trim());
}

function renderizarAgentes() {
  const termo = norm(el('buscaAgentes').value.trim());
  const crismaFiltro = el('filtroCrismaAgentes').value;
  const statusFiltro = norm(el('filtroStatusAgentes').value);

  // contagem nas sub-abas e destaque da aba aberta
  const nNovos = linhasAgentes.filter(l => l.grupo === 'novos').length, nAtivos = linhasAgentes.filter(l => l.grupo === 'ativos').length;
  el('btnSubAgNovos').textContent = '🆕 Novos agentes (' + nNovos + ')';
  el('btnSubAgAtivos').textContent = '⭐ Agentes ativos (' + nAtivos + ')';
  el('btnSubAgNovos').classList.toggle('ativa', grupoAgentes === 'novos');
  el('btnSubAgAtivos').classList.toggle('ativa', grupoAgentes === 'ativos');
  el('btnSubAgNovos').setAttribute('aria-pressed', String(grupoAgentes === 'novos'));
  el('btnSubAgAtivos').setAttribute('aria-pressed', String(grupoAgentes === 'ativos'));
  el('introAgentesNovos').hidden = grupoAgentes !== 'novos';
  el('introAgentesAtivos').hidden = grupoAgentes !== 'ativos';

  const statusMsg = el('statusMsgAgentes');
  const doGrupo = linhasAgentes.filter(l => l.grupo === grupoAgentes);

  const filtrados = doGrupo.filter(l => {
    const bateTexto = !termo || norm([l.nome, l.apelido, l.whatsapp, l.email, l.qual, l.desde, l.comunidade, l.areas, l.funcao, l.atuaEm, l.equipamentos, l.disponibilidade].join(' ')).includes(termo);
    const bateCrisma = !crismaFiltro || norm(l.crisma) === crismaFiltro;
    const bateStatus = !statusFiltro || norm(l.status) === statusFiltro;
    return bateTexto && bateCrisma && bateStatus;
  }).sort((a, b) => (valorDataHora(b.data) - valorDataHora(a.data)) || (b.ordem - a.ordem)); // mais novos no topo

  statusMsg.textContent = doGrupo.length + ' cadastro(s) encontrado(s)' + (filtrados.length !== doGrupo.length ? ' · ' + filtrados.length + ' no filtro.' : '.');

  const corpo = el('tabelaAgentesCorpo');
  corpo.innerHTML = '';

  if (filtrados.length === 0) {
    corpo.innerHTML = '<tr><td colspan="7">Nenhum cadastro encontrado.</td></tr>';
    return;
  }

  filtrados.forEach(l => {
    const ehAtivos = l.grupo === 'ativos';
    const ativo = norm(l.status) === 'ativo';
    const afastado = norm(l.status) === 'afastado';
    const emContato = norm(l.status).startsWith('em contato');
    const statusClasse = ativo ? 'resolvido' : (emContato || afastado ? 'andamento' : 'pendente');
    const crismado = norm(l.crisma) === 'sim';
    const participa = norm(l.participa) === 'sim';
    const wa = linkWhatsApp(l.whatsapp);
    const nomeCurto = l.apelido || l.nome;
    const extras = dadosExtrasAgente(l).map(([r, v]) => `<p><strong>${escapeHtml(r)}:</strong> ${escapeHtml(v)}</p>`).join('');

    const detalhes = `
      <details class="detalhes-cat">
        <summary>Ver dados</summary>
        <p><strong>Nome completo:</strong> ${escapeHtml(l.nome || '—')}</p>
        <p><strong>Nascimento:</strong> ${escapeHtml(l.nascimento || '—')}</p>
        <p><strong>E-mail:</strong> ${l.email ? `<a href="mailto:${escapeAttr(l.email)}">${escapeHtml(l.email)}</a>` : '—'}</p>
        ${extras}
        <p class="no-print"><button type="button" class="btn-acao btn-editar btn-ag" data-acao="ficha" data-linha="${l.linha}" title="Abrir a ficha de cadastro completa, já preenchida (de lá dá para imprimir)">📄 Abrir ficha completa</button> <button type="button" class="btn-acao btn-editar btn-ag" data-acao="foto-modal" data-linha="${l.linha}" title="Adicionar ou trocar a foto deste agente">📷 ${l.foto ? 'Trocar foto' : 'Adicionar foto'}</button></p>
      </details>`;

    const botoesStatus = ehAtivos
      ? (afastado ? `<button class="btn-acao btn-resolver btn-ag" data-acao="reativar" data-linha="${l.linha}">↩ Voltou a atuar</button>` : `<button class="btn-acao btn-editar btn-ag" data-acao="afastar" data-linha="${l.linha}">⏸ Afastado(a)</button>`)
      : `${!ativo && !emContato ? `<button class="btn-acao btn-editar btn-ag" data-acao="contato" data-linha="${l.linha}">▶ Em contato</button>` : ''}
          ${!ativo ? `<button class="btn-acao btn-resolver btn-ag" data-acao="ativar" data-linha="${l.linha}" title="Passa para os ativos (Status Ativo)">✅ Ativar</button>` : `<button class="btn-acao btn-editar btn-ag" data-acao="reabrir" data-linha="${l.linha}">↩ Reabrir</button>`}`;

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td data-label="Data">${escapeHtml(l.data)}</td>
      <td data-label="Agente"><div class="ag-celula">${htmlAvatarAgente(l)}<div class="ag-celula-texto"><strong>${escapeHtml(nomeCurto)}</strong>${l.apelido && l.nome ? `<br><small>${escapeHtml(l.nome)}</small>` : ''}${situacaoAgenteInfo(l) ? '<br>' + htmlSeloAgente(l) : ''}${ehAtivos && l.funcao ? `<br><small>🎯 ${escapeHtml(l.funcao)}</small>` : ''}${detalhes}</div></div></td>
      <td data-label="WhatsApp">${escapeHtml(l.whatsapp)}</td>
      <td data-label="Crisma"><span class="status-pill ${crismado ? 'resolvido' : 'pendente'}">${escapeHtml(l.crisma || '—')}</span></td>
      <td data-label="Pastoral / grupo">${participa ? escapeHtml(l.qual || 'Sim') : (norm(l.participa) === 'nao' ? 'Não participa' : '—')}</td>
      <td data-label="Status"><span class="status-pill ${statusClasse}">${escapeHtml(l.status)}</span></td>
      <td data-label="Ação" class="no-print acoes-recado acoes-agente">
        <div class="acoes-linha">
          ${wa ? `<a href="${escapeAttr(wa)}" target="_blank" rel="noopener" class="btn-acao">💬 WhatsApp</a>` : ''}
          <button class="btn-acao btn-editar btn-ag" data-acao="ficha" data-linha="${l.linha}" title="Abrir a ficha já preenchida (de lá dá para imprimir)">📄 Ficha</button>
          ${botoesStatus}
        </div>
      </td>
    `;
    corpo.appendChild(tr);
  });
}

// Ficha de cadastro já preenchida com o que a pessoa informou no formulário (mesmo layout da ficha em branco, Ficha_Cadastro_Agente_Pascom.pdf).
// Devolve um documento HTML completo para abrir numa janela: a ficha aparece para conferir e a barra do topo tem o botão "Imprimir"
// (a barra não sai no papel; a ficha imprime em 1 página A4).
function htmlFichaAgente(l) {
  const e = escapeHtml;
  const campo = (rot, val, cls) => `<div class="campo ${cls || ''}"><span class="l">${rot}</span><span class="v">${e(val || '')}</span></div>`;
  const cx = (marcado, texto) => `<span><i class="cx">${marcado ? '✕' : ''}</i>${texto}</span>`;
  // 5514997222096 -> (14) 99722-2096 (só quando tem o formato de número brasileiro; senão mostra como está)
  const telBonito = (t) => {
    const m = String(t || '').match(/^55(\d{2})(9?\d{4})(\d{4})$/);
    return m ? `(${m[1]}) ${m[2]}-${m[3]}` : (t || '');
  };
  const crismaSim = norm(l.crisma) === 'sim';
  const crismaNao = norm(l.crisma) === 'nao';
  const participa = norm(l.participa) === 'sim';
  const naoParticipa = norm(l.participa) === 'nao';
  const dataCadastro = String(l.data || '').split(' ')[0];
  const brasao = new URL('brasao.png', location.href).href;
  const ehAtivos = l.grupo === 'ativos';
  const tituloFicha = ehAtivos ? 'Ficha de Cadastro — Agente Ativo da Pascom' : 'Ficha de Cadastro — Novo Agente da Pascom';
  const extrasFicha = dadosExtrasAgente(l).filter(([r]) => r !== 'Confirmou o 1º encontro').map(([r, v]) => [r, String(v).length > 170 ? String(v).slice(0, 167) + '…' : v]);

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">
<title>Ficha de cadastro — ${e(l.apelido || l.nome)}</title>
<style>
  @page { size: A4; margin: 0; }
  :root { --vinho:#7a1f2b; --vinho-escuro:#591622; --dourado:#c9a24a; --creme:#faf7f0; --texto:#2b2420; --linha:#8f847a; }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin:0; width:210mm; height:297mm; overflow:hidden; font-family:"Segoe UI", Arial, sans-serif; font-size:9.5pt; line-height:1.3; color:var(--texto); position:relative; }
  .topo { background: radial-gradient(circle at 25% 30%, #8a2b32 0%, var(--vinho-escuro) 80%); color:#fff; padding:6mm 14mm; display:flex; align-items:center; gap:6mm; border-bottom:2.2mm solid var(--dourado); }
  .topo img { height:17mm; }
  .topo .sup { color:#e3c88a; font-size:8pt; letter-spacing:1.4px; text-transform:uppercase; }
  .topo .nome { font-family:Georgia, serif; font-size:15pt; font-weight:700; line-height:1.15; margin:0.5mm 0 1mm; color:#f1dfae; }
  .topo .contato { font-size:8pt; color:#eadfd2; }
  .conteudo { padding:7mm 14mm 0; }
  h1 { font-family:Georgia, serif; color:var(--vinho); font-size:17pt; margin:0; line-height:1.15; text-align:center; }
  .subtitulo { text-align:center; color:#6b6055; font-size:8.5pt; margin:1mm 0 4mm; }
  .aviso { background:var(--creme); border-left:3px solid var(--dourado); padding:2.5mm 4mm; margin:0 0 1mm; border-radius:2px; font-size:8.8pt; line-height:1.38; }
  .aviso .t { font-size:9.5pt; font-weight:700; color:var(--vinho); letter-spacing:0.4px; margin-bottom:1.2mm; }
  .aviso p { margin:0 0 1.4mm; }
  .aviso p:last-child { margin-bottom:0; font-weight:700; color:var(--vinho); }
  h2 { font-size:9.5pt; color:#fff; background:var(--vinho); margin:5mm 0 1mm; padding:1mm 3mm; border-radius:2px; letter-spacing:0.3px; }
  .linha { display:flex; gap:4mm; }
  .campo { flex:1; min-height:15mm; border-bottom:1px solid var(--linha); padding-top:1mm; }
  .campo .l { display:block; font-size:7pt; color:#7a6f66; text-transform:uppercase; letter-spacing:0.3px; }
  .campo .v { display:block; font-size:10.5pt; font-weight:600; color:#1d1a17; margin-top:1.2mm; }
  .campo.p2 { flex:2; } .campo.p3 { flex:3; }
  .dados-foto { display:flex; gap:5mm; align-items:flex-start; }
  .dados-campos { flex:1; min-width:0; }
  .foto-ficha { flex:0 0 30mm; width:30mm; height:38mm; margin-top:1mm; border:1px solid var(--linha); border-radius:2px; background:#fdfbf6; display:flex; align-items:center; justify-content:center; overflow:hidden; text-align:center; font-size:7pt; color:#9a8f84; text-transform:uppercase; }
  .foto-ficha img { width:100%; height:100%; object-fit:cover; }
  .extras-ficha { font-size:8.2pt; line-height:1.28; margin:1mm 0 0; }
  .extras-ficha p { margin:0 0 0.8mm; }
  body.compacta h2 { margin-top:3mm; }
  body.compacta .aviso { padding:1.6mm 3mm; font-size:8.2pt; line-height:1.3; }
  body.compacta .aviso p { margin-bottom:1mm; }
  body.compacta .campo { min-height:12mm; }
  body.compacta .pergunta { margin-top:2.5mm; }
  body.compacta .opcoes { padding:1mm 0 0.5mm; }
  body.compacta .autoriza { margin-top:3mm; font-size:8pt; }
  body.compacta .assina { margin-top:7mm; }
  body.compacta .uso { margin-top:4mm; }
  body.compacta .conteudo { padding-top:5mm; }
  .pergunta { margin-top:5mm; font-size:9.5pt; font-weight:600; }
  .opcoes { display:flex; flex-wrap:wrap; gap:1.5mm 8mm; align-items:center; padding:2mm 0 1mm; font-size:9.5pt; }
  .cx { display:inline-block; width:3.6mm; height:3.6mm; border:1px solid #4a4038; margin-right:1.8mm; vertical-align:-0.7mm; font-style:normal; font-size:9pt; line-height:3.3mm; text-align:center; font-weight:700; }
  .qual { flex:1; min-width:70mm; border-bottom:1px solid var(--linha); height:6mm; font-size:10.5pt; font-weight:600; line-height:5.5mm; }
  .autoriza { background:var(--creme); border-left:3px solid var(--dourado); padding:2.5mm 3.5mm; margin-top:6mm; font-size:8.5pt; line-height:1.4; border-radius:2px; }
  .assina { display:flex; gap:8mm; margin-top:12mm; }
  .assina .a { flex:3; border-top:1px solid var(--linha); padding-top:1mm; font-size:7.5pt; color:#7a6f66; text-align:center; }
  .assina .d { flex:1; border-top:1px solid var(--linha); padding-top:1mm; font-size:7.5pt; color:#7a6f66; text-align:center; }
  .uso { margin-top:8mm; border:1.2px dashed #a89a8a; border-radius:3px; padding:1.5mm 3mm 0; background:#fdfbf6; }
  .uso .tit { font-size:7.5pt; font-weight:700; color:var(--vinho); text-transform:uppercase; letter-spacing:0.6px; }
  .uso .campo { min-height:10mm; }
  .rodape { position:absolute; left:0; right:0; bottom:5mm; text-align:center; font-size:7.5pt; color:#888; }
  .barra { position:fixed; top:0; left:0; right:0; z-index:10; display:flex; align-items:center; justify-content:center; gap:12px; flex-wrap:wrap; padding:8px 12px; background:#2b2420; color:#f1dfae; font:600 14px "Segoe UI", Arial, sans-serif; box-shadow:0 2px 6px rgba(0,0,0,.35); }
  .barra button { font:600 14px "Segoe UI", Arial, sans-serif; padding:8px 16px; border-radius:6px; border:0; cursor:pointer; background:#c9a24a; color:#2b2420; }
  .barra button.sec { background:#eadfd2; }
  @media screen { html { background:#d9d4cc; } body { margin:62px auto 20px; background:#fff; box-shadow:0 2px 12px rgba(0,0,0,.3); } }
  @media print { .barra { display:none !important; } }
</style></head><body class="${extrasFicha.length ? 'compacta' : ''}">
<div class="barra"><span>Ficha de cadastro — ${e(l.apelido || l.nome)}</span><button type="button" onclick="window.print()">🖨️ Imprimir</button><button type="button" class="sec" onclick="window.close()">Fechar</button></div>
<div class="topo"><img src="${brasao}" alt=""><div>
  <div class="sup">Paróquia</div><div class="nome">Sagrado Coração de Jesus</div>
  <div class="contato">Diocese de Marília · Rua Etelvina Teixeira da Silva, 17 — Marília/SP · Secretaria: (14) 3425-1732</div>
</div></div>
<div class="conteudo">
  <h1>${tituloFicha}</h1>
  <p class="subtitulo">Pastoral da Comunicação · Dados informados no cadastro pela internet. Complete à mão o que estiver em branco.</p>

${ehAtivos ? '' : `  <div class="aviso">
    <div class="t">INSCRIÇÕES PASCOM | 23/11 a 10/01</div>
    <p>O primeiro encontro, de participação obrigatória, será no dia 16 de janeiro, às 16h, na Igreja Matriz. Pedimos que reservem essa data em suas agendas. Caso não possam comparecer, deverão justificar posteriormente à coordenação.</p>
    <p>Será criado um grupo de WhatsApp com os inscritos para o envio de orientações e informações próximas à data do encontro.</p>
    <p>Esperamos por vocês!</p>
  </div>

`}
  <h2>Dados do agente</h2>
  <div class="dados-foto">
    <div class="dados-campos">
      <div class="linha">${campo('Nome completo', l.nome, 'p3')}${campo('Data de nascimento', l.nascimento)}</div>
      <div class="linha">${campo('Nome abreviado (como gosta de ser chamado(a))', l.apelido, 'p3')}${campo('Telefone / WhatsApp com DDD', telBonito(l.whatsapp), 'p2')}</div>
      <div class="linha">${campo('E-mail', l.email, 'p3')}${campo('Situação na Pascom', (situacaoAgenteInfo(l) || { texto: '' }).texto.replace(/^[^\p{L}]+/u, '').split(' · ')[0], 'p2')}${campo('Agente desde', l.desde)}</div>
    </div>
    <div class="foto-ficha">${l.foto ? `<img src="${e(l.foto)}" alt="Foto">` : '<span>Foto<br>3×4</span>'}</div>
  </div>

  <h2>Sacramento e participação na paróquia</h2>
  <div class="pergunta">Já recebeu o Sacramento da Crisma?</div>
  <div class="opcoes">${cx(crismaSim, 'Sim')}${cx(crismaNao, 'Não')}</div>

  <div class="pergunta">Participa de alguma pastoral, movimento ou grupo da paróquia?</div>
  <div class="opcoes">${cx(participa, 'Sim. Qual?')}<span class="qual">${e(participa ? l.qual : '')}</span></div>
  <div class="opcoes" style="padding-top:0;">${cx(naoParticipa, 'Não')}</div>

  ${extrasFicha.length ? `<h2>${ehAtivos ? 'Atuação na Pascom' : 'Interesse e disponibilidade'}</h2>
  <div class="extras-ficha">${extrasFicha.map(([r, v]) => `<p><b>${e(r)}:</b> ${e(v)}</p>`).join('')}</div>` : ''}

  <div class="autoriza"><strong>Autorização.</strong> Declaro que as informações acima são verdadeiras.
  Autorizo a paróquia a usar estes dados <strong>somente</strong> para o cadastro e o contato da Pascom,
  com sigilo e cuidado, conforme a Lei Geral de Proteção de Dados (Lei nº 13.709/2018).</div>
  <div class="assina"><div class="a">Assinatura</div><div class="d">Data</div></div>

  <div class="uso"><div class="tit">Uso da Pascom</div>
    <div class="linha">${campo('Recebido por', 'Cadastro pela internet')}${campo('Data', dataCadastro)}${campo('Situação (novo / em contato / ativo)', l.status)}</div>
    <div class="linha">${campo('Observações da equipe', '', 'p3')}</div>
  </div>
</div>
<div class="rodape">Paróquia Sagrado Coração de Jesus · Marília/SP</div>
</body></html>`;
}

function abrirFichaAgente(linhaNumero) {
  const l = linhasAgentes.find(x => x.linha === linhaNumero);
  if (!l) return;
  const janela = window.open('', '_blank');
  if (!janela) {
    alert('O navegador bloqueou a janela da ficha. Permita pop-ups para este site (ícone na barra de endereço) e tente de novo.');
    return;
  }
  janela.document.open();
  janela.document.write(htmlFichaAgente(l));
  janela.document.close();
}

async function atualizarStatusAgente(chave, novoStatus) {
  const l = linhasAgentes.find(x => x.linha === chave);
  if (!l) return;
  const dados = [{ range: `${l.aba}!J${l.linhaReal}`, values: [[novoStatus]] }];
  // NOVO marcado como "Ativo": passa para "Agentes ativos" (mesma linha) e, se ainda não tinha, ganha "Agente desde" = mês/ano de hoje (coluna L).
  // A coluna K ("Origem do cadastro") nunca muda: guarda por qual formulário a pessoa entrou.
  if (l.grupo === 'novos' && novoStatus === 'Ativo' && !l.desde) {
    const hoje = new Date();
    const mesAno = String(hoje.getMonth() + 1).padStart(2, '0') + '/' + hoje.getFullYear();
    dados.push({ range: `${l.aba}!L${l.linhaReal}`, values: [[mesAno]] });
  }
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${CONFIG.AGENTES_SHEET_ID}/values:batchUpdate`;

  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ valueInputOption: 'RAW', data: dados }),
    });
    if (!resp.ok) { const err = new Error('status ' + resp.status); err.status = resp.status; throw err; }
    await carregarAgentes();
  } catch (e) {
    alert(mensagemErroGravacao(e, l.aba, 'planilha Pascom_Cadastros_e_Atas'));
  }
}


// ---------- Escalas (aba "Escalas" da planilha da Pascom; o painel lê e acrescenta linhas; correções são feitas na planilha) ----------
let linhasEscala = [];

// "05/12/2026" -> Date; qualquer outra coisa (sem ano, data impossível) -> null
function dataEscala(texto) {
  const m = String(texto || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return d.getDate() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 ? d : null;
}
// "19h30" -> 1170, "10H" -> 600 (para ordenar as missas do mesmo dia)
function minutosEscala(texto) {
  const m = String(texto || '').match(/(\d{1,2})\s*[hH:]\s*(\d{2})?/);
  return m ? Number(m[1]) * 60 + Number(m[2] || 0) : 0;
}
function diaSemanaEscala(d) {
  return ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'][d.getDay()];
}
function inicioDeHoje() {
  const h = new Date();
  return new Date(h.getFullYear(), h.getMonth(), h.getDate());
}
function nomeCurtoEscala(nome) {
  const p = String(nome || '').trim().split(/\s+/)[0] || '';
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}
// Mensagem pronta do botão "Lembrar" (a pessoa que clica confere e envia)
function linkLembreteEscala(l) {
  const base = linkWhatsApp(l.whatsapp);
  if (!base || !l.dia) return '';
  const dd = String(l.dia.getDate()).padStart(2, '0') + '/' + String(l.dia.getMonth() + 1).padStart(2, '0');
  const texto = 'Olá, ' + nomeCurtoEscala(l.nome) + '! Lembrando que você está na escala' +
    (l.funcao ? ' (' + l.funcao + ')' : '') + ': ' + diaSemanaEscala(l.dia) + ', ' + dd +
    (l.horario ? ', às ' + l.horario : '') + '. Chegue 30 minutos antes. ' +
    (l.obs ? l.obs + ' ' : '') + 'Pascom 🙏';
  return base + '?text=' + encodeURIComponent(texto);
}

async function carregarEscalas() {
  const statusMsg = el('statusMsgEscala');
  statusMsg.textContent = 'Carregando a escala...';
  try {
    const valores = await buscarValoresSheet(CONFIG.ESCALAS_RANGE, CONFIG.AGENTES_SHEET_ID);
    linhasEscala = valores.map((row) => ({
      data: (row[0] || '').trim(), dia: dataEscala(row[0]), horario: (row[1] || '').trim(), funcao: (row[2] || '').trim(),
      nome: (row[3] || '').trim(), whatsapp: (row[4] || '').trim(), obs: (row[5] || '').trim(),
    })).filter(l => l.data || l.nome);
    const funcoes = [...new Set(linhasEscala.map(l => l.funcao).filter(Boolean))].sort();
    const sel = el('filtroFuncaoEscala');
    const antes = sel.value;
    sel.innerHTML = '<option value="">Todas as funções</option>' + funcoes.map(f => `<option value="${escapeAttr(escapeHtml(f))}">${escapeHtml(f)}</option>`).join('');
    sel.value = funcoes.includes(antes) ? antes : '';
    renderizarEscalas();
  } catch (e) {
    linhasEscala = [];
    el('tabelaEscalaCorpo').innerHTML = '';
    statusMsg.textContent = e.message === 'SEM_PERMISSAO'
      ? 'Sua conta Google não tem permissão de acesso à planilha da Pascom.'
      : e.message === 'STATUS_400'
        ? 'Ainda não há escala salva (a aba "' + CONFIG.ESCALAS_ABA + '" não existe na planilha). Monte a primeira em "➕ Nova escala".'
        : 'Erro ao carregar a escala. Tente de novo.';
  }
}

function renderizarEscalas() {
  const termo = norm(el('buscaEscala').value.trim());
  const funcao = el('filtroFuncaoEscala').value;
  const periodo = el('filtroPeriodoEscala').value;
  const hoje = inicioDeHoje();
  const futuras = linhasEscala.filter(l => l.dia && l.dia >= hoje);
  const proximoDia = futuras.length ? Math.min(...futuras.map(l => l.dia.getTime())) : null;

  // Linha com data ilegível aparece em "Próximas" e "Todas", marcada, para ninguém sumir da escala sem perceber.
  const lista = linhasEscala.filter(l =>
    (!termo || norm(l.nome).includes(termo)) &&
    (!funcao || l.funcao === funcao) &&
    (periodo === 'todas' || (periodo === 'passadas' ? (l.dia && l.dia < hoje) : (!l.dia || l.dia >= hoje)))
  ).sort((a, b) => ((a.dia ? a.dia.getTime() : Infinity) - (b.dia ? b.dia.getTime() : Infinity)) || (minutosEscala(a.horario) - minutosEscala(b.horario)));
  if (periodo === 'passadas') lista.reverse();

  const semData = linhasEscala.filter(l => !l.dia).length;
  el('statusMsgEscala').textContent = lista.length + ' horário(s) na lista.' +
    (semData ? ' Atenção: ' + semData + ' linha(s) sem data válida (use dia/mês/ano).' : '') +
    (periodo === 'proximas' && linhasEscala.length && !futuras.length ? ' A escala acabou: cadastre as próximas datas.' : '');

  const corpo = el('tabelaEscalaCorpo');
  if (!lista.length) { corpo.innerHTML = '<tr><td colspan="6">Nenhum horário encontrado.</td></tr>'; return; }
  corpo.innerHTML = lista.map(l => {
    const lembrete = l.dia && l.dia >= hoje ? linkLembreteEscala(l) : '';
    const dia = l.dia ? `<strong>${escapeHtml(l.data)}</strong><br><small>${diaSemanaEscala(l.dia)}</small>`
      : `<span class="status-pill pendente">${escapeHtml(l.data || 'sem data')}</span>`;
    return `<tr class="${l.dia && l.dia.getTime() === proximoDia ? 'escala-proxima' : ''}">
      <td data-label="Data">${dia}</td>
      <td data-label="Horário">${escapeHtml(l.horario)}</td>
      <td data-label="Função">${escapeHtml(l.funcao)}</td>
      <td data-label="Responsável"><strong>${escapeHtml(l.nome || '— sem responsável —')}</strong>${l.obs ? `<br><small>${escapeHtml(l.obs)}</small>` : ''}</td>
      <td data-label="WhatsApp">${escapeHtml(l.whatsapp)}</td>
      <td data-label="Ação" class="no-print">${lembrete ? `<a href="${escapeAttr(lembrete)}" target="_blank" rel="noopener" class="btn-acao">💬 Lembrar</a>` : ''}</td>
    </tr>`;
  }).join('');
}

// ---------- Nova escala: gera as datas, escolhe os responsáveis e acrescenta na aba "Escalas" ----------
const HORARIOS_PADRAO = [
  { id: 'padraoSabado', semana: 6, horario: '19h30' },
  { id: 'padraoDomManha', semana: 0, horario: '10h' },
  { id: 'padraoDomNoite', semana: 0, horario: '19h' },
];
const CABECALHO_ESCALA = ['Data', 'Horário', 'Função', 'Responsável', 'WhatsApp', 'Observação'];
let rascunhoEscala = []; // { id, dia, horario, nome, whatsapp, obs, telAuto }
let proximoIdRascunho = 1;
let gravandoEscala = false;

const dois = (n) => String(n).padStart(2, '0');
function textoData(d) { return dois(d.getDate()) + '/' + dois(d.getMonth() + 1) + '/' + d.getFullYear(); }
function valorCampoData(d) { return d.getFullYear() + '-' + dois(d.getMonth() + 1) + '-' + dois(d.getDate()); }
function lerCampoData(v) {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? dataEscala(m[3] + '/' + m[2] + '/' + m[1]) : null;
}
// "19:30" -> "19h30", "10:00" -> "10h"
function horarioDoCampo(v) {
  const m = String(v || '').match(/^(\d{2}):(\d{2})/);
  return m ? Number(m[1]) + 'h' + (m[2] === '00' ? '' : m[2]) : '';
}
function chaveEscala(dia, horario) { return textoData(dia) + '|' + minutosEscala(horario); }
// Horários de datashow que já existem na escala salva (linha sem função conta como datashow)
function chavesSalvas(linhas) {
  return new Set(linhas.filter(l => l.dia && (!l.funcao || norm(l.funcao) === norm(CONFIG.ESCALAS_FUNCAO))).map(l => chaveEscala(l.dia, l.horario)));
}
function rascunhoComNomes() { return rascunhoEscala.some(r => r.nome.trim()); }

function telefoneEscala(numero) {
  let d = String(numero || '').replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7);
  if (d.length === 10) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6);
  return String(numero || '').trim();
}
// Quem pode ser escolhido: quem já apareceu na escala (vale o telefone mais recente) e os agentes com Status "Ativo"
function pessoasEscala() {
  const mapa = new Map();
  [...linhasEscala].sort((a, b) => (a.dia ? a.dia.getTime() : 0) - (b.dia ? b.dia.getTime() : 0)).forEach((l) => {
    if (!l.nome) return;
    const antes = mapa.get(norm(l.nome));
    mapa.set(norm(l.nome), { nome: l.nome, whatsapp: l.whatsapp || (antes ? antes.whatsapp : '') });
  });
  linhasAgentes.filter(a => norm(a.status) === 'ativo').forEach((a) => {
    const nome = String(a.apelido || a.nome).trim();
    if (nome && !mapa.has(norm(nome))) mapa.set(norm(nome), { nome, whatsapp: telefoneEscala(a.whatsapp) });
  });
  return mapa;
}
function atualizarListaPessoas() {
  const nomes = [...pessoasEscala().values()].map(p => p.nome).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  el('listaPessoas').innerHTML = nomes.map(n => `<option value="${escapeAttr(escapeHtml(n))}"></option>`).join('');
}

// Período sugerido: do dia seguinte ao último da escala (ou hoje) até o fim do mês seguinte
function sugerirPeriodo() {
  if (el('novaInicio').value || el('novaFim').value) return;
  const dias = linhasEscala.filter(l => l.dia).map(l => l.dia.getTime());
  let ini = inicioDeHoje();
  if (dias.length) {
    const ultimo = new Date(Math.max(...dias));
    const seguinte = new Date(ultimo.getFullYear(), ultimo.getMonth(), ultimo.getDate() + 1);
    if (seguinte > ini) ini = seguinte;
  }
  el('novaInicio').value = valorCampoData(ini);
  el('novaFim').value = valorCampoData(new Date(ini.getFullYear(), ini.getMonth() + 2, 0));
}

// Põe um horário no rascunho; devolve false se ele já existe (salvo ou no próprio rascunho)
function incluirNoRascunho(dia, horario, salvas) {
  const chave = chaveEscala(dia, horario);
  if (salvas.has(chave) || rascunhoEscala.some(r => chaveEscala(r.dia, r.horario) === chave)) return false;
  rascunhoEscala.push({ id: proximoIdRascunho++, dia, horario, nome: '', whatsapp: '', obs: '', telAuto: false });
  return true;
}
function gerarDatas() {
  const msg = el('statusMsgNova');
  const ini = lerCampoData(el('novaInicio').value), fim = lerCampoData(el('novaFim').value);
  const marcados = HORARIOS_PADRAO.filter(h => el(h.id).checked);
  if (!ini || !fim) { msg.textContent = 'Preencha as datas "De" e "Até".'; return; }
  if (fim < ini) { msg.textContent = 'A data "Até" está antes da data "De".'; return; }
  if ((fim - ini) / 86400000 > 190) { msg.textContent = 'Escolha um período de até 6 meses.'; return; }
  if (!marcados.length) { msg.textContent = 'Marque pelo menos um horário.'; return; }
  const salvas = chavesSalvas(linhasEscala);
  let novas = 0, fora = 0;
  for (let d = new Date(ini); d <= fim; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    marcados.filter(h => h.semana === d.getDay()).forEach((h) => { if (incluirNoRascunho(new Date(d), h.horario, salvas)) novas++; else fora++; });
  }
  renderizarRascunho();
  msg.textContent = novas + ' horário(s) acrescentado(s).' + (fora ? ' ' + fora + ' já estava(m) na escala ou no rascunho.' : '') + ' ' + resumoRascunho();
}
function adicionarDataEspecial() {
  const msg = el('statusMsgNova');
  const dia = lerCampoData(el('extraData').value), horario = horarioDoCampo(el('extraHora').value);
  if (!dia || !horario) { msg.textContent = 'Preencha o dia e o horário da data especial.'; return; }
  if (!incluirNoRascunho(dia, horario, chavesSalvas(linhasEscala))) { msg.textContent = textoData(dia) + ' às ' + horario + ' já está na escala ou no rascunho.'; return; }
  renderizarRascunho();
  msg.textContent = textoData(dia) + ' às ' + horario + ' acrescentado. ' + resumoRascunho();
}
function resumoRascunho() {
  if (!rascunhoEscala.length) return '';
  const sem = rascunhoEscala.filter(r => !r.nome.trim()).length;
  return 'Rascunho: ' + rascunhoEscala.length + ' horário(s)' + (sem ? ', ' + sem + ' sem responsável.' : ', todos com responsável.');
}
function renderizarRascunho() {
  rascunhoEscala.sort((a, b) => (a.dia - b.dia) || (minutosEscala(a.horario) - minutosEscala(b.horario)));
  const corpo = el('tabelaNovaCorpo');
  if (!rascunhoEscala.length) { corpo.innerHTML = '<tr><td colspan="6">Nenhuma data no rascunho. Use o passo 1 ou o passo 2.</td></tr>'; return; }
  const campo = (r, nome, extra) => `<input type="text" data-id="${r.id}" data-campo="${nome}" value="${escapeAttr(escapeHtml(r[nome]))}" ${extra}>`;
  corpo.innerHTML = rascunhoEscala.map((r) => {
    const quando = textoData(r.dia) + ' ' + r.horario;
    return `<tr>
      <td data-label="Data"><strong>${textoData(r.dia)}</strong><br><small>${diaSemanaEscala(r.dia)}</small></td>
      <td data-label="Horário">${escapeHtml(r.horario)}</td>
      <td data-label="Responsável">${campo(r, 'nome', `list="listaPessoas" autocomplete="off" placeholder="Escolha ou digite" aria-label="Responsável em ${quando}"`)}</td>
      <td data-label="WhatsApp">${campo(r, 'whatsapp', `inputmode="tel" autocomplete="off" placeholder="(14) 90000-0000" aria-label="WhatsApp em ${quando}"`)}</td>
      <td data-label="Observação">${campo(r, 'obs', `autocomplete="off" aria-label="Observação em ${quando}"`)}</td>
      <td data-label="Ação" class="no-print"><button type="button" class="btn-acao btn-excluir" data-remover="${r.id}" aria-label="Tirar ${quando} do rascunho">✖</button></td>
    </tr>`;
  }).join('');
}
function digitarNoRascunho(campo) {
  const r = rascunhoEscala.find(x => x.id === Number(campo.dataset.id));
  if (!r) return;
  r[campo.dataset.campo] = campo.value;
  if (campo.dataset.campo === 'whatsapp') r.telAuto = false;
  if (campo.dataset.campo === 'nome' && (!r.whatsapp || r.telAuto)) {
    // o telefone acompanha o nome escolhido; ao trocar de nome, o telefone automático do anterior sai
    const p = pessoasEscala().get(norm(campo.value.trim()));
    r.whatsapp = p ? p.whatsapp : '';
    r.telAuto = !!(p && p.whatsapp);
    const tel = el('tabelaNovaCorpo').querySelector(`input[data-id="${r.id}"][data-campo="whatsapp"]`);
    if (tel) tel.value = r.whatsapp;
  }
  el('statusMsgNova').textContent = resumoRascunho();
}

async function pedirSheets(caminho, corpo) {
  const resp = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + CONFIG.AGENTES_SHEET_ID + caminho, corpo
    ? { method: 'POST', headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
    : { headers: { Authorization: 'Bearer ' + accessToken } });
  if (!resp.ok) { const err = new Error('status ' + resp.status); err.status = resp.status; throw err; }
  return resp.json();
}
// Lê a aba inteira antes de gravar; se ela ainda não existir, cria
async function lerEscalaParaGravar() {
  try {
    return (await pedirSheets('/values/' + encodeURIComponent(CONFIG.ESCALAS_ABA + '!A1:F'))).values || [];
  } catch (e) {
    if (e.status !== 400) throw e;
    await pedirSheets(':batchUpdate', { requests: [{ addSheet: { properties: { title: CONFIG.ESCALAS_ABA } } }] });
    return [];
  }
}
async function salvarEscalaNova() {
  if (gravandoEscala) return;
  const msg = el('statusMsgNova');
  const total = rascunhoEscala.length;
  if (!total) { msg.textContent = 'Monte as datas antes de salvar.'; return; }
  const sem = rascunhoEscala.filter(r => !r.nome.trim()).length;
  if (!confirm('Salvar ' + total + ' horário(s) na escala?' + (sem ? '\n\nAtenção: ' + sem + ' ainda sem responsável.' : ''))) return;
  gravandoEscala = true;
  el('btnSalvarEscala').disabled = true;
  el('btnEntrarDeNovo').hidden = true;
  msg.textContent = 'Salvando...';
  try {
    const atuais = await lerEscalaParaGravar();
    const salvas = chavesSalvas(atuais.slice(1).map(row => ({ dia: dataEscala(row[0]), horario: row[1] || '', funcao: (row[2] || '').trim() })));
    const repetidos = rascunhoEscala.filter(r => salvas.has(chaveEscala(r.dia, r.horario)));
    if (repetidos.length) {
      msg.textContent = 'Não salvei nada: ' + repetidos.map(r => textoData(r.dia) + ' ' + r.horario).join(', ') +
        ' já está(ão) na escala (alguém pode ter salvo antes). Tire do rascunho e salve de novo.';
      return;
    }
    // RAW: o texto é gravado como foi digitado (data não troca dia por mês e nada vira fórmula)
    const linhas = rascunhoEscala.map(r => [textoData(r.dia), r.horario, CONFIG.ESCALAS_FUNCAO, r.nome.trim(), r.whatsapp.trim(), r.obs.trim()]);
    if (!atuais.length) linhas.unshift(CABECALHO_ESCALA);
    await pedirSheets('/values/' + encodeURIComponent(CONFIG.ESCALAS_ABA + '!A:F') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', { values: linhas });
    rascunhoEscala = [];
    renderizarRascunho();
    el('novaInicio').value = ''; el('novaFim').value = '';
    msg.textContent = '';
    await carregarEscalas();
    el('buscaEscala').value = ''; el('filtroFuncaoEscala').value = ''; el('filtroPeriodoEscala').value = 'proximas';
    renderizarEscalas();
    trocarSubEscala('atual');
    el('statusMsgEscala').textContent = '✅ ' + total + ' horário(s) salvos na escala. ' + el('statusMsgEscala').textContent;
  } catch (e) {
    if (e.status === 401) {
      msg.textContent = 'Sua sessão do Google expirou e nada foi salvo. Entre de novo e toque em Salvar.';
      el('btnEntrarDeNovo').hidden = false;
    } else {
      msg.textContent = mensagemErroGravacao(e, CONFIG.ESCALAS_ABA, 'planilha Pascom_Cadastros_e_Atas');
    }
  } finally {
    gravandoEscala = false;
    el('btnSalvarEscala').disabled = false;
  }
}
function trocarSubEscala(qual) {
  const nova = qual === 'nova';
  el('subEscalaNova').hidden = !nova;
  el('subEscalaAtual').hidden = nova;
  [['btnEscalaAtual', !nova], ['btnEscalaNova', nova]].forEach(([id, ativa]) => {
    el(id).classList.toggle('ativa', ativa);
    el(id).setAttribute('aria-pressed', String(ativa));
  });
  if (nova) { sugerirPeriodo(); atualizarListaPessoas(); renderizarRascunho(); }
}

// ---------- Calendário (aba "Calendario") ----------
let linhasCal = [];
let edicaoCal = null; // { base, linhas: [{ id, data, antes, atividade, horario, local }], apagadas }
let proximoIdCal = 1;
let gravandoCal = false;
const CABECALHO_CAL = ['Data', 'Atividade', 'Horário', 'Local'];

// Linhas da planilha sem as vazias, sempre com as 4 colunas
function limparCal(valores) {
  return valores.map(r => [0, 1, 2, 3].map(i => String(r[i] || '').trim())).filter(r => r.some(Boolean));
}
async function lerCal() {
  return (await pedirSheets('/values/' + encodeURIComponent(CONFIG.CALENDARIO_RANGE))).values || [];
}
// O que está nos campos agora, no formato da planilha
function camposCal() {
  return limparCal(edicaoCal.linhas.map(l => {
    const d = l.data ? lerCampoData(l.data) : null;
    return [d ? textoData(d) : l.antes, l.atividade, l.horario, l.local];
  }));
}
function calMudou() {
  return !!edicaoCal && (edicaoCal.apagadas > 0 || JSON.stringify(camposCal()) !== edicaoCal.base);
}

function mostrarEdicaoCal(editando) {
  el('editorCal').hidden = !editando;
  el('verCal').hidden = editando;
}
function fecharEdicaoCal() {
  edicaoCal = null;
  el('tabelaCalEditCorpo').innerHTML = '';
  el('statusMsgCalEdit').textContent = '';
  el('btnEntrarDeNovoCal').hidden = true;
  mostrarEdicaoCal(false);
}
function renderizarEdicaoCal() {
  el('tabelaCalEditCorpo').innerHTML = edicaoCal.linhas.map(l => {
    const campo = (nome, valor, rotulo, tipo) => `<input type="${tipo || 'text'}" data-id="${l.id}" data-campo="${nome}" value="${escapeAttr(escapeHtml(valor))}" aria-label="${rotulo}">`;
    return `<tr data-linha="${l.id}">
      <td data-label="Data">${campo('data', l.data, 'Data', 'date')}${!l.data && l.antes ? `<br><small>na planilha: ${escapeHtml(l.antes)}</small>` : ''}</td>
      <td data-label="Atividade">${campo('atividade', l.atividade, 'Atividade')}</td>
      <td data-label="Horário">${campo('horario', l.horario, 'Horário')}</td>
      <td data-label="Local">${campo('local', l.local, 'Local')}</td>
      <td><button type="button" class="btn-acao" data-apagar="${l.id}" title="Apagar esta data">🗑️ Apagar</button></td>
    </tr>`;
  }).join('');
}
function novaLinhaCal(r) {
  const d = dataEscala(r[0]);
  return { id: proximoIdCal++, data: d ? valorCampoData(d) : '', antes: d ? '' : r[0], atividade: r[1], horario: r[2], local: r[3] };
}

async function editarCalendario() {
  const msg = el('statusMsgCal');
  el('btnEditarCal').disabled = true;
  msg.textContent = 'Abrindo para edição...';
  try {
    const atuais = limparCal(await lerCal()); // sempre edita o que está na planilha agora
    edicaoCal = { base: JSON.stringify(atuais), linhas: atuais.map(novaLinhaCal), apagadas: 0 };
    renderizarEdicaoCal();
    el('statusMsgCalEdit').textContent = '';
    mostrarEdicaoCal(true);
    renderizarCalendario();
  } catch (e) {
    msg.textContent = e.status === 401 ? 'Sua sessão do Google expirou. Saia, entre de novo e toque em Editar.'
      : 'Não consegui abrir para edição. Tente de novo.';
  } finally {
    el('btnEditarCal').disabled = false;
  }
}

function adicionarLinhaCal() {
  const l = novaLinhaCal(['', '', '', '']);
  edicaoCal.linhas.push(l);
  renderizarEdicaoCal();
  el('tabelaCalEditCorpo').querySelector(`input[data-id="${l.id}"]`).focus();
}

function cancelarEdicaoCal() {
  if (gravandoCal) return;
  if (calMudou() && !confirm('Sair da edição sem salvar? As mudanças serão perdidas.')) return;
  fecharEdicaoCal();
  carregarCalendario();
}

async function salvarCalendario() {
  if (gravandoCal) return;
  const msg = el('statusMsgCalEdit');
  const novas = camposCal();
  const ruins = novas.filter(r => !dataEscala(r[0]) || !r[1]);
  if (ruins.length) {
    msg.textContent = 'Não salvei: falta data ou atividade em ' + ruins.length + ' linha(s): ' + ruins.map(r => r[0] || r[1] || r[2] || r[3]).join(', ') + '.';
    return;
  }
  if (!novas.length) { msg.textContent = 'Não salvei: o calendário ficaria vazio. Deixe ao menos uma data ou toque em Cancelar.'; return; }
  if (!calMudou()) { fecharEdicaoCal(); carregarCalendario(); return; }
  if (!confirm('Salvar o calendário com ' + novas.length + ' data(s)?' + (edicaoCal.apagadas ? '\n\nAtenção: ' + edicaoCal.apagadas + ' data(s) serão apagadas.' : ''))) return;
  gravandoCal = true;
  el('btnSalvarCal').disabled = true;
  el('btnEntrarDeNovoCal').hidden = true;
  msg.textContent = 'Salvando...';
  try {
    const atuais = await lerCal();
    if (JSON.stringify(limparCal(atuais)) !== edicaoCal.base) {
      msg.textContent = 'Não salvei: alguém mudou o calendário enquanto você editava. Anote suas mudanças, toque em Cancelar e edite de novo.';
      return;
    }
    novas.sort((a, b) => dataEscala(a[0]) - dataEscala(b[0]));
    // Grava a aba de uma vez: as linhas que sobraram ficam em branco. RAW: nada vira fórmula.
    const linhas = novas.slice();
    while (linhas.length < atuais.length) linhas.push(['', '', '', '']);
    const aba = CONFIG.CALENDARIO_RANGE.split('!')[0];
    await pedirSheets('/values:batchUpdate', { valueInputOption: 'RAW', data: [{ range: aba + '!A1:D' + (linhas.length + 1), values: [CABECALHO_CAL, ...linhas] }] });
    fecharEdicaoCal();
    el('filtroPeriodoCal').value = 'proximas';
    await carregarCalendario();
    el('statusMsgCal').textContent = '✅ Calendário salvo. ' + el('statusMsgCal').textContent;
  } catch (e) {
    if (e.status === 401) {
      msg.textContent = 'Sua sessão do Google expirou e nada foi salvo. Toque em Entrar de novo e depois em Salvar.';
      el('btnEntrarDeNovoCal').hidden = false;
    } else {
      msg.textContent = mensagemErroGravacao(e, CONFIG.CALENDARIO_RANGE.split('!')[0], 'planilha Pascom_Cadastros_e_Atas');
    }
  } finally {
    gravandoCal = false;
    el('btnSalvarCal').disabled = false;
  }
}

async function carregarCalendario() {
  const statusMsg = el('statusMsgCal');
  statusMsg.textContent = 'Carregando o calendário...';
  try {
    const valores = await buscarValoresSheet(CONFIG.CALENDARIO_RANGE, CONFIG.AGENTES_SHEET_ID);
    linhasCal = valores.map((row) => ({
      data: (row[0] || '').trim(), dia: dataEscala(row[0]), atividade: (row[1] || '').trim(),
      horario: (row[2] || '').trim(), local: (row[3] || '').trim(),
    })).filter(l => l.data || l.atividade);
    renderizarCalendario();
  } catch (e) {
    linhasCal = [];
    el('tabelaCalCorpo').innerHTML = '';
    statusMsg.textContent = e.message === 'SEM_PERMISSAO'
      ? 'Sua conta Google não tem permissão de acesso à planilha da Pascom.'
      : e.message === 'STATUS_400'
        ? 'A aba "Calendario" não existe na planilha.'
        : 'Erro ao carregar o calendário. Tente de novo.';
  }
}

function renderizarCalendario() {
  const periodo = el('filtroPeriodoCal').value;
  const hoje = inicioDeHoje();
  const futuras = linhasCal.filter(l => l.dia && l.dia >= hoje);
  const proximoDia = futuras.length ? Math.min(...futuras.map(l => l.dia.getTime())) : null;
  const lista = linhasCal.filter(l => periodo === 'todas' || (periodo === 'passadas' ? (l.dia && l.dia < hoje) : (!l.dia || l.dia >= hoje)))
    .sort((a, b) => (a.dia ? a.dia.getTime() : Infinity) - (b.dia ? b.dia.getTime() : Infinity));
  if (periodo === 'passadas') lista.reverse();

  el('statusMsgCal').textContent = lista.length + ' data(s) na lista.';
  const corpo = el('tabelaCalCorpo');
  if (!lista.length) { corpo.innerHTML = '<tr><td colspan="4">Nenhuma data encontrada.</td></tr>'; return; }
  corpo.innerHTML = lista.map(l => {
    const dia = l.dia ? `<strong>${escapeHtml(l.data)}</strong><br><small>${diaSemanaEscala(l.dia)}</small>`
      : `<span class="status-pill pendente">${escapeHtml(l.data || 'sem data')}</span>`;
    return `<tr class="${l.dia && l.dia.getTime() === proximoDia ? 'escala-proxima' : ''}">
      <td data-label="Data">${dia}</td>
      <td data-label="Atividade"><strong>${escapeHtml(l.atividade)}</strong></td>
      <td data-label="Horário">${escapeHtml(l.horario || '—')}</td>
      <td data-label="Local">${escapeHtml(l.local || '—')}</td>
    </tr>`;
  }).join('');
}

function trocarAbaPrincipal(aba) {
  [['btnAbaAgentes', 'abaAgentes', 'agentes'], ['btnAbaEscalas', 'abaEscalas', 'escalas'], ['btnAbaCalendario', 'abaCalendario', 'calendario']].forEach(([id, painel, nome]) => {
    const ativa = aba === nome;
    el(painel).hidden = !ativa;
    el(id).classList.toggle('ativa', ativa);
    el(id).setAttribute('aria-pressed', String(ativa));
  });
}

window.addEventListener('DOMContentLoaded', () => {
  iniciarBotaoGoogle();

  // Seções e Escalas
  el('btnAbaAgentes').addEventListener('click', () => trocarAbaPrincipal('agentes'));
  el('btnAbaEscalas').addEventListener('click', () => trocarAbaPrincipal('escalas'));
  el('btnAbaCalendario').addEventListener('click', () => trocarAbaPrincipal('calendario'));
  el('filtroPeriodoCal').addEventListener('change', renderizarCalendario);
  el('btnAtualizarCal').addEventListener('click', carregarCalendario);
  el('btnImprimirCal').addEventListener('click', () => window.print());
  el('buscaEscala').addEventListener('input', renderizarEscalas);
  el('filtroFuncaoEscala').addEventListener('change', renderizarEscalas);
  el('filtroPeriodoEscala').addEventListener('change', renderizarEscalas);
  el('btnAtualizarEscala').addEventListener('click', carregarEscalas);
  el('btnImprimirEscala').addEventListener('click', () => window.print());
  // Nova escala
  el('btnEscalaAtual').addEventListener('click', () => trocarSubEscala('atual'));
  el('btnEscalaNova').addEventListener('click', () => trocarSubEscala('nova'));
  el('btnGerarDatas').addEventListener('click', gerarDatas);
  el('btnAdicionarData').addEventListener('click', adicionarDataEspecial);
  el('btnSalvarEscala').addEventListener('click', salvarEscalaNova);
  el('btnEntrarDeNovo').addEventListener('click', () => { el('btnEntrarDeNovo').hidden = true; el('statusMsgNova').textContent = resumoRascunho(); if (clienteGoogle) clienteGoogle.requestAccessToken(); });
  el('btnLimparRascunho').addEventListener('click', () => {
    if (rascunhoEscala.length && !confirm('Apagar o rascunho da nova escala? A escala já salva não muda.')) return;
    rascunhoEscala = []; renderizarRascunho(); el('statusMsgNova').textContent = '';
  });
  el('tabelaNovaCorpo').addEventListener('input', (e) => { if (e.target.dataset.campo) digitarNoRascunho(e.target); });
  el('tabelaNovaCorpo').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-remover]');
    if (!b) return;
    rascunhoEscala = rascunhoEscala.filter(r => r.id !== Number(b.dataset.remover));
    renderizarRascunho(); el('statusMsgNova').textContent = resumoRascunho();
  });
  // Edição do calendário
  el('btnEditarCal').addEventListener('click', editarCalendario);
  el('btnMaisCal').addEventListener('click', adicionarLinhaCal);
  el('btnSalvarCal').addEventListener('click', salvarCalendario);
  el('btnCancelarCal').addEventListener('click', cancelarEdicaoCal);
  el('btnEntrarDeNovoCal').addEventListener('click', () => { el('btnEntrarDeNovoCal').hidden = true; el('statusMsgCalEdit').textContent = 'Depois de entrar, toque em Salvar.'; if (clienteGoogle) clienteGoogle.requestAccessToken(); });
  el('tabelaCalEditCorpo').addEventListener('input', (e) => {
    const l = edicaoCal && edicaoCal.linhas.find(x => x.id === Number(e.target.dataset.id));
    if (l) l[e.target.dataset.campo] = e.target.value;
  });
  el('tabelaCalEditCorpo').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-apagar]');
    if (!b) return;
    const l = edicaoCal.linhas.find(x => x.id === Number(b.dataset.apagar));
    if (l.data || l.antes || l.atividade) edicaoCal.apagadas++;
    edicaoCal.linhas = edicaoCal.linhas.filter(x => x !== l);
    renderizarEdicaoCal();
  });
  window.addEventListener('beforeunload', (e) => { if (rascunhoComNomes() || calMudou()) { e.preventDefault(); e.returnValue = ''; } });
  el('abaEscalas').addEventListener('click', (e) => {
    const b = e.target.closest('.btn-ajuda');
    if (!b) return;
    const caixa = el(b.dataset.ajuda);
    caixa.hidden = !caixa.hidden;
    b.setAttribute('aria-expanded', String(!caixa.hidden));
  });

  // Agentes da Pascom
  el('buscaAgentes').addEventListener('input', renderizarAgentes);
  el('filtroCrismaAgentes').addEventListener('change', renderizarAgentes);
  el('filtroStatusAgentes').addEventListener('change', renderizarAgentes);
  el('btnAtualizarAgentes').addEventListener('click', carregarAgentes);
  el('btnImprimirAgentes').addEventListener('click', () => window.print());
  el('btnFichaBrancoAgentes').addEventListener('click', () => window.open('Ficha_Cadastro_Agente_Pascom.pdf', '_blank'));
  // "?" da aba (mostra/esconde as instruções) e botão de copiar o link do formulário
  el('abaAgentes').addEventListener('click', async (e) => {
    const btnAjuda = e.target.closest('.btn-ajuda');
    if (btnAjuda) {
      const caixa = el(btnAjuda.dataset.ajuda);
      caixa.hidden = !caixa.hidden;
      btnAjuda.setAttribute('aria-expanded', String(!caixa.hidden));
      return;
    }
    const btnCopiar = e.target.closest('.btn-copiar-link-ag');
    if (btnCopiar) {
      // A mensagem "Link copiado!" aparece ao lado do botão clicado (antes ficava sempre na linha dos ativos e parecia que tinha copiado o link errado).
      document.querySelectorAll('.msg-copiar-link').forEach((m) => { m.textContent = ''; });
      const msg = btnCopiar.parentElement.querySelector('.msg-copiar-link') || el('msgCopiarLinkAgentes');
      try {
        await navigator.clipboard.writeText(el(btnCopiar.dataset.alvo).textContent.trim());
        msg.textContent = 'Link copiado!';
      } catch (err) {
        msg.textContent = 'Não consegui copiar. Selecione o link acima e copie com Ctrl+C.';
      }
      clearTimeout(window._tmCopiarLink); window._tmCopiarLink = setTimeout(() => { msg.textContent = ''; }, 3000);
    }
  });
  el('btnSubAgNovos').addEventListener('click', () => trocarGrupoAgentes('novos'));
  el('btnSubAgAtivos').addEventListener('click', () => trocarGrupoAgentes('ativos'));
  el('tabelaAgentesCorpo').addEventListener('click', (e) => {
    const foto = e.target.closest('img[data-acao="foto"]');
    if (foto) { abrirFotoAgente(Number(foto.dataset.linha)); return; }
    const nova = e.target.closest('button[data-acao="foto-nova"]');
    if (nova) { abrirModalFotoAgente(Number(nova.dataset.linha)); return; }
    const b = e.target.closest('.btn-ag');
    if (!b) return;
    const linha = Number(b.dataset.linha);
    if (b.dataset.acao === 'ficha') abrirFichaAgente(linha);
    else if (b.dataset.acao === 'foto-modal') abrirModalFotoAgente(linha);
    else if (b.dataset.acao === 'contato') atualizarStatusAgente(linha, 'Em contato');
    else if (b.dataset.acao === 'reabrir') atualizarStatusAgente(linha, 'Novo');
    else if (b.dataset.acao === 'afastar' && confirm('Marcar esta pessoa como afastada (não está atuando no momento)? Ela continua na lista de agentes ativos.')) atualizarStatusAgente(linha, 'Afastado');
    else if (b.dataset.acao === 'reativar') atualizarStatusAgente(linha, 'Ativo');
    else if (b.dataset.acao === 'ativar' && confirm('Confirma que quer marcar este cadastro como Ativo (já faz parte da equipe)? Se a pessoa ainda estiver como "Novo agente", ela passa a "Já é agente" desde este mês.')) atualizarStatusAgente(linha, 'Ativo');
  });

  el('btnSair').addEventListener('click', sair);
});
