import { firebaseConfig } from "./config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  orderBy
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// ---------- Controle de Tema (Claro / Noturno) ----------
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("controle_pontos_theme", theme);
  const meta = document.getElementById("meta-theme-color");
  if (meta) {
    meta.setAttribute("content", theme === "dark" ? "#0b0f19" : "#f4f6fb");
  }
}

document.querySelectorAll(".js-theme-toggle").forEach((btn) => {
  btn.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") || "light";
    applyTheme(current === "dark" ? "light" : "dark");
  });
});

// Verifica se o Firebase foi configurado
const isFirebaseConfigured =
  firebaseConfig.apiKey && !firebaseConfig.apiKey.includes("COLE_SUA_API_KEY");

let auth = null;
let db = null;
let unsubscribeSnapshot = null;

// Estado da aplicação
let compras = [];
let filtroTitular = "Todos";
let modoVisualizacao = "cards";

// Elementos DOM
const demoBanner = document.getElementById("demo-banner");
const authScreen = document.getElementById("auth-screen");
const appContainer = document.getElementById("app-container");
const btnLogout = document.getElementById("btn-logout");
const listaEl = document.getElementById("lista-compras");

// Modais e Formulários
const modalCompra = document.getElementById("modal-compra");
const formCompra = document.getElementById("form-compra");
const modalEntrega = document.getElementById("modal-entrega");
const formEntrega = document.getElementById("form-entrega");

// ---------- Utilitários de Data e Formatação ----------
function parseLocalDate(dateStr) {
  if (!dateStr) return null;
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function formatDateBR(dateObj) {
  if (!dateObj) return "—";
  return dateObj.toLocaleDateString("pt-BR");
}

function addDays(dateObj, days) {
  const result = new Date(dateObj);
  result.setDate(result.getDate() + Number(days));
  return result;
}

function diffDays(start, end) {
  const msPerDay = 1000 * 60 * 60 * 24;
  return Math.round((end - start) / msPerDay);
}

function todayLocal() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function formatNumber(num) {
  return Number(num || 0).toLocaleString("pt-BR");
}

function formatCurrency(val) {
  return Number(val || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
}

function getProgramaClass(programa) {
  const map = {
    "Livelo": "prog-livelo",
    "Smiles": "prog-smiles",
    "Esfera": "prog-esfera",
    "Latam Pass": "prog-latam",
    "Azul": "prog-azul"
  };
  return map[programa] || "";
}

// ---------- Motor de Cálculo Automático de Status ----------
function calcularDetalhesCompra(c) {
  const pontosEsperados = Math.round(Number(c.valor) * Number(c.multiplicador));
  const dataCompraObj = parseLocalDate(c.dataCompra);
  const dataEntregaObj = parseLocalDate(c.dataEntrega);
  const basePrazo = c.basePrazo || "entrega";
  const prazoDias = Number(c.prazoDias || 0);

  let dataBaseObj = basePrazo === "entrega" ? dataEntregaObj : dataCompraObj;
  let dataPrevistaObj = dataBaseObj ? addDays(dataBaseObj, prazoDias) : null;

  let statusCalculado = c.statusManual || "pendente";
  let statusTexto = "";
  let progressoPct = 0;
  let tempoTexto = "";

  if (statusCalculado === "creditado") {
    statusTexto = "Creditado";
    progressoPct = 100;
    tempoTexto = "Pontos recebidos na conta";
  } else if (statusCalculado === "cancelado") {
    statusTexto = "Cancelado";
    progressoPct = 0;
    tempoTexto = "Compra cancelada / devolvida";
  } else if (basePrazo === "entrega" && !dataEntregaObj) {
    statusCalculado = "aguardando_entrega";
    statusTexto = "Aguardando entrega";
    progressoPct = 15;
    tempoTexto = `Prazo de ${prazoDias}d começa após a entrega`;
  } else {
    const hoje = todayLocal();
    const diasRestantes = diffDays(hoje, dataPrevistaObj);
    const diasDecorridos = diffDays(dataBaseObj, hoje);

    if (diasRestantes < 0) {
      statusCalculado = "vencido";
      statusTexto = "Prazo vencido";
      progressoPct = 100;
      const atraso = Math.abs(diasRestantes);
      tempoTexto = `Venceu há ${atraso} ${atraso === 1 ? "dia" : "dias"} • Cobrar!`;
    } else {
      statusCalculado = "aguardando_prazo";
      statusTexto = "Aguardando prazo";
      progressoPct = Math.min(100, Math.max(5, Math.round((diasDecorridos / prazoDias) * 100)));
      tempoTexto =
        diasRestantes === 0
          ? "Previsão de crédito hoje!"
          : `Faltam ${diasRestantes} ${diasRestantes === 1 ? "dia" : "dias"}`;
    }
  }

  return {
    ...c,
    pontosEsperados,
    dataCompraObj,
    dataEntregaObj,
    dataPrevistaObj,
    statusCalculado,
    statusTexto,
    progressoPct,
    tempoTexto
  };
}

// ---------- Persistência (Firebase Nuvem ou LocalStorage) ----------
function salvarLocalStorage() {
  localStorage.setItem("pontos_compras_backup", JSON.stringify(compras));
}

function carregarLocalStorage() {
  const raw = localStorage.getItem("pontos_compras_backup");
  compras = raw ? JSON.parse(raw) : [];
  renderizarTudo();
}

async function criarCompra(dados) {
  if (isFirebaseConfigured && db) {
    await addDoc(collection(db, "compras"), {
      ...dados,
      criadoEm: Date.now()
    });
  } else {
    compras.unshift({ id: String(Date.now()), ...dados, criadoEm: Date.now() });
    salvarLocalStorage();
    renderizarTudo();
  }
}

async function atualizarCompra(id, dados) {
  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, "compras", id), dados);
  } else {
    compras = compras.map((item) => (item.id === id ? { ...item, ...dados } : item));
    salvarLocalStorage();
    renderizarTudo();
  }
}

async function excluirCompra(id) {
  if (!confirm("Deseja realmente excluir este lançamento?")) return;
  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, "compras", id));
  } else {
    compras = compras.filter((item) => item.id !== id);
    salvarLocalStorage();
    renderizarTudo();
  }
}

// ---------- Renderização (KPIs + Cards / Tabela) ----------
function renderizarTudo() {
  const processadas = compras.map(calcularDetalhesCompra);

  const porTitular =
    filtroTitular === "Todos"
      ? processadas
      : processadas.filter((c) => c.titular === filtroTitular);

  const aguardando = porTitular.filter(
    (c) => c.statusCalculado === "aguardando_prazo" || c.statusCalculado === "aguardando_entrega"
  );
  const vencidos = porTitular.filter((c) => c.statusCalculado === "vencido");
  const creditados = porTitular.filter((c) => c.statusCalculado === "creditado");

  const somaPontos = (arr) => arr.reduce((acc, item) => acc + item.pontosEsperados, 0);

  document.getElementById("kpi-aguardando").textContent = `${formatNumber(somaPontos(aguardando))} pts`;
  document.getElementById("kpi-aguardando-qtd").textContent = `${aguardando.length} ${aguardando.length === 1 ? "compra" : "compras"}`;

  document.getElementById("kpi-vencidos").textContent = `${formatNumber(somaPontos(vencidos))} pts`;
  document.getElementById("kpi-vencidos-qtd").textContent = `${vencidos.length} ${vencidos.length === 1 ? "compra" : "compras"}`;

  document.getElementById("kpi-creditados").textContent = `${formatNumber(somaPontos(creditados))} pts`;
  document.getElementById("kpi-creditados-qtd").textContent = `${creditados.length} ${creditados.length === 1 ? "compra" : "compras"}`;

  const statusFiltro = document.getElementById("filter-status").value;
  const programaFiltro = document.getElementById("filter-programa").value;
  const buscaFiltro = document.getElementById("filter-busca").value.trim().toLowerCase();

  const filtradas = porTitular.filter((c) => {
    if (statusFiltro === "ativos") {
      if (c.statusCalculado === "creditado" || c.statusCalculado === "cancelado") return false;
    } else if (statusFiltro !== "todos" && c.statusCalculado !== statusFiltro) {
      return false;
    }

    if (programaFiltro !== "todos" && c.programa !== programaFiltro) return false;

    if (buscaFiltro) {
      const texto = `${c.loja} ${c.pedido || ""} ${c.obs || ""}`.toLowerCase();
      if (!texto.includes(buscaFiltro)) return false;
    }

    return true;
  });

  filtradas.sort((a, b) => {
    const peso = { vencido: 1, aguardando_prazo: 2, aguardando_entrega: 3, creditado: 4, cancelado: 5 };
    if (peso[a.statusCalculado] !== peso[b.statusCalculado]) {
      return peso[a.statusCalculado] - peso[b.statusCalculado];
    }
    if (a.dataPrevistaObj && b.dataPrevistaObj) {
      return a.dataPrevistaObj - b.dataPrevistaObj;
    }
    return 0;
  });

  if (filtradas.length === 0) {
    listaEl.className = "cards-grid";
    listaEl.innerHTML = `<div class="empty-state">Nenhuma compra encontrada com os filtros atuais.</div>`;
    return;
  }

  if (modoVisualizacao === "cards") {
    renderizarCards(filtradas);
  } else {
    renderizarTabela(filtradas);
  }
}

function renderizarCards(lista) {
  listaEl.className = "cards-grid";
  listaEl.innerHTML = lista
    .map((c) => {
      const titularClass = c.titular === "Iago" ? "tag-iago" : "tag-leticia";
      const progClass = getProgramaClass(c.programa);
      const corBarra =
        c.statusCalculado === "vencido"
          ? "var(--red)"
          : c.statusCalculado === "creditado"
          ? "var(--green)"
          : c.statusCalculado === "aguardando_entrega"
          ? "var(--blue)"
          : "var(--amber)";

      return `
        <article class="compra-card ${c.statusCalculado === "vencido" ? "is-vencido" : ""}">
          <div class="card-top">
            <div>
              <div class="loja-title">${c.loja}</div>
              <div class="meta-tags">
                <span class="tag ${titularClass}">${c.titular}</span>
                <span class="tag ${progClass}">${c.programa}</span>
                ${c.pedido ? `<span class="tag">#${c.pedido}</span>` : ""}
              </div>
            </div>
            <span class="badge badge-${c.statusCalculado}">${c.statusTexto}</span>
          </div>

          <div class="pontos-destaque">
            <span class="pontos-num">+${formatNumber(c.pontosEsperados)} pts</span>
            <span class="pontos-calc">${formatCurrency(c.valor)} × ${c.multiplicador}x</span>
          </div>

          <div class="datas-info">
            <div><span>Compra</span>${formatDateBR(c.dataCompraObj)}</div>
            <div><span>Entrega</span>${formatDateBR(c.dataEntregaObj)}</div>
            <div><span>Base do prazo</span>${c.basePrazo === "entrega" ? "Entrega" : "Compra"} (+${c.prazoDias}d)</div>
            <div><span>Previsão crédito</span><strong>${formatDateBR(c.dataPrevistaObj)}</strong></div>
          </div>

          <div class="progress-wrap">
            <div class="progress-bar">
              <div class="progress-fill" style="width: ${c.progressoPct}%; background: ${corBarra};"></div>
            </div>
            <span class="progress-label">${c.tempoTexto}</span>
          </div>

          ${c.obs ? `<div class="card-obs">${c.obs}</div>` : ""}

          <div class="card-actions">
            ${
              c.statusCalculado === "aguardando_entrega"
                ? `<button class="btn btn-primary btn-sm" data-action="entrega" data-id="${c.id}">Registrar entrega</button>`
                : ""
            }
            ${
              c.statusCalculado !== "creditado" && c.statusCalculado !== "cancelado"
                ? `<button class="btn btn-success btn-sm" data-action="creditar" data-id="${c.id}">✓ Creditado</button>`
                : `<button class="btn btn-outline btn-sm" data-action="reabrir" data-id="${c.id}">Reabrir</button>`
            }
            <button class="btn btn-outline btn-sm" data-action="editar" data-id="${c.id}">Editar</button>
            <button class="btn btn-ghost btn-sm" data-action="excluir" data-id="${c.id}">Excluir</button>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderizarTabela(lista) {
  listaEl.className = "table-wrapper";
  listaEl.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Titular</th>
          <th>Loja / Programa</th>
          <th>Compra / Entrega</th>
          <th>Previsão</th>
          <th>Pontos</th>
          <th>Status</th>
          <th>Ações</th>
        </tr>
      </thead>
      <tbody>
        ${lista
          .map(
            (c) => `
          <tr>
            <td><span class="tag ${c.titular === "Iago" ? "tag-iago" : "tag-leticia"}">${c.titular}</span></td>
            <td><strong>${c.loja}</strong><br><span class="tag ${getProgramaClass(c.programa)}" style="margin-top:4px;display:inline-block;">${c.programa}</span>${c.pedido ? ` <small style="color:var(--muted)">#${c.pedido}</small>` : ""}</td>
            <td>C: ${formatDateBR(c.dataCompraObj)}<br>E: ${formatDateBR(c.dataEntregaObj)}</td>
            <td><strong>${formatDateBR(c.dataPrevistaObj)}</strong><br><small style="color:var(--muted)">${c.tempoTexto}</small></td>
            <td><strong style="color:var(--primary)">+${formatNumber(c.pontosEsperados)} pts</strong><br><small style="color:var(--muted)">${formatCurrency(c.valor)} (${c.multiplicador}x)</small></td>
            <td><span class="badge badge-${c.statusCalculado}">${c.statusTexto}</span></td>
            <td>
              <div style="display:flex;gap:4px;flex-wrap:wrap;">
                ${
                  c.statusCalculado === "aguardando_entrega"
                    ? `<button class="btn btn-primary btn-sm" data-action="entrega" data-id="${c.id}">Entrega</button>`
                    : ""
                }
                ${
                  c.statusCalculado !== "creditado"
                    ? `<button class="btn btn-success btn-sm" data-action="creditar" data-id="${c.id}">✓</button>`
                    : ""
                }
                <button class="btn btn-outline btn-sm" data-action="editar" data-id="${c.id}">Editar</button>
                <button class="btn btn-ghost btn-sm" data-action="excluir" data-id="${c.id}">×</button>
              </div>
            </td>
          </tr>
        `
          )
          .join("")}
      </tbody>
    </table>
  `;
}

// ---------- Eventos de Ação nos Cards/Tabela ----------
listaEl.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;

  const { action, id } = btn.dataset;
  const item = compras.find((c) => c.id === id);
  if (!item) return;

  if (action === "creditar") {
    await atualizarCompra(id, { statusManual: "creditado" });
  } else if (action === "reabrir") {
    await atualizarCompra(id, { statusManual: "pendente" });
  } else if (action === "excluir") {
    await excluirCompra(id);
  } else if (action === "entrega") {
    document.getElementById("entrega-compra-id").value = id;
    document.getElementById("input-data-entrega-rapida").value = new Date().toISOString().slice(0, 10);
    modalEntrega.showModal();
  } else if (action === "editar") {
    abrirModalEdicao(item);
  }
});

// ---------- Modal de Cadastro / Edição ----------
function atualizarPreviewFormulario() {
  const valor = Number(document.getElementById("campo-valor").value || 0);
  const mult = Number(document.getElementById("campo-multiplicador").value || 0);
  const dataCompra = parseLocalDate(document.getElementById("campo-data-compra").value);
  const dataEntrega = parseLocalDate(document.getElementById("campo-data-entrega").value);
  const basePrazo = document.getElementById("campo-base-prazo").value;
  const prazoDias = Number(document.getElementById("campo-prazo-dias").value || 0);

  const pontos = Math.round(valor * mult);
  document.getElementById("preview-pontos").textContent = `${formatNumber(pontos)} pts`;

  const base = basePrazo === "entrega" ? dataEntrega : dataCompra;
  if (base && prazoDias > 0) {
    document.getElementById("preview-data").textContent = formatDateBR(addDays(base, prazoDias));
  } else if (basePrazo === "entrega" && !dataEntrega) {
    document.getElementById("preview-data").textContent = "Aguardando data de entrega";
  } else {
    document.getElementById("preview-data").textContent = "Preencha as datas";
  }
}

["campo-valor", "campo-multiplicador", "campo-data-compra", "campo-data-entrega", "campo-base-prazo", "campo-prazo-dias"].forEach(
  (id) => document.getElementById(id).addEventListener("input", atualizarPreviewFormulario)
);

document.getElementById("btn-nova-compra").addEventListener("click", () => {
  formCompra.reset();
  document.getElementById("compra-id").value = "";
  document.getElementById("modal-titulo").textContent = "Nova Compra Bonificada";
  if (filtroTitular !== "Todos") {
    document.getElementById("campo-titular").value = filtroTitular;
  }
  document.getElementById("campo-data-compra").value = new Date().toISOString().slice(0, 10);
  atualizarPreviewFormulario();
  modalCompra.showModal();
});

function abrirModalEdicao(item) {
  document.getElementById("compra-id").value = item.id;
  document.getElementById("modal-titulo").textContent = "Editar Compra";
  document.getElementById("campo-titular").value = item.titular;
  document.getElementById("campo-programa").value = item.programa;
  document.getElementById("campo-loja").value = item.loja;
  document.getElementById("campo-pedido").value = item.pedido || "";
  document.getElementById("campo-valor").value = item.valor;
  document.getElementById("campo-multiplicador").value = item.multiplicador;
  document.getElementById("campo-data-compra").value = item.dataCompra || "";
  document.getElementById("campo-data-entrega").value = item.dataEntrega || "";
  document.getElementById("campo-base-prazo").value = item.basePrazo || "entrega";
  document.getElementById("campo-prazo-dias").value = item.prazoDias || 45;
  document.getElementById("campo-obs").value = item.obs || "";
  atualizarPreviewFormulario();
  modalCompra.showModal();
}

document.getElementById("btn-fechar-modal").addEventListener("click", () => modalCompra.close());
document.getElementById("btn-cancelar-modal").addEventListener("click", () => modalCompra.close());

formCompra.addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = document.getElementById("compra-id").value;

  const dados = {
    titular: document.getElementById("campo-titular").value,
    programa: document.getElementById("campo-programa").value,
    loja: document.getElementById("campo-loja").value.trim(),
    pedido: document.getElementById("campo-pedido").value.trim(),
    valor: Number(document.getElementById("campo-valor").value),
    multiplicador: Number(document.getElementById("campo-multiplicador").value),
    dataCompra: document.getElementById("campo-data-compra").value,
    dataEntrega: document.getElementById("campo-data-entrega").value,
    basePrazo: document.getElementById("campo-base-prazo").value,
    prazoDias: Number(document.getElementById("campo-prazo-dias").value),
    obs: document.getElementById("campo-obs").value.trim()
  };

  if (id) {
    await atualizarCompra(id, dados);
  } else {
    await criarCompra({ ...dados, statusManual: "pendente" });
  }

  modalCompra.close();
});

// Modal de entrega rápida
document.getElementById("btn-fechar-entrega").addEventListener("click", () => modalEntrega.close());
document.getElementById("btn-cancelar-entrega").addEventListener("click", () => modalEntrega.close());

formEntrega.addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = document.getElementById("entrega-compra-id").value;
  const dataEntrega = document.getElementById("input-data-entrega-rapida").value;
  await atualizarCompra(id, { dataEntrega });
  modalEntrega.close();
});

// ---------- Filtros e Controles ----------
document.getElementById("titular-filter").addEventListener("click", (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn) return;
  document.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  filtroTitular = btn.dataset.titular;
  renderizarTudo();
});

document.querySelectorAll(".view-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".view-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    modoVisualizacao = btn.dataset.view;
    renderizarTudo();
  });
});

["filter-status", "filter-programa", "filter-busca"].forEach((id) => {
  document.getElementById(id).addEventListener("input", renderizarTudo);
});

// ---------- Inicialização Firebase / Modo Local ----------
if (isFirebaseConfigured) {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
  btnLogout.classList.remove("hidden");

  onAuthStateChanged(auth, (user) => {
    if (user) {
      authScreen.classList.add("hidden");
      appContainer.classList.remove("hidden");
      const q = query(collection(db, "compras"), orderBy("criadoEm", "desc"));
      unsubscribeSnapshot = onSnapshot(q, (snapshot) => {
        compras = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderizarTudo();
      });
    } else {
      if (unsubscribeSnapshot) unsubscribeSnapshot();
      appContainer.classList.add("hidden");
      authScreen.classList.remove("hidden");
    }
  });

  document.getElementById("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("login-email").value.trim();
    const senha = document.getElementById("login-password").value;
    const errEl = document.getElementById("login-error");
    errEl.classList.add("hidden");

    try {
      await signInWithEmailAndPassword(auth, email, senha);
    } catch {
      errEl.textContent = "E-mail ou senha inválidos.";
      errEl.classList.remove("hidden");
    }
  });

  btnLogout.addEventListener("click", () => signOut(auth));
} else {
  demoBanner.classList.remove("hidden");
  carregarLocalStorage();
}
