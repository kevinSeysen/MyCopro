/* ==========================================================================
   MyCopro — logique applicative
   ========================================================================== */

const STORAGE_KEY = 'mycopro_data_v1';

function defaultData() {
  const year = new Date().getFullYear();
  return {
    immeuble: {
      nom: 'Ma copropriété',
      adresse: '',
      nbLots: '',
      totalTantiemes: '',
    },
    selectedYear: year,
    selectedLotFilter: '',
    dashboardMode: 'global',
    dashboardLotId: '',
    lots: [],
    appelsFonds: [],
    budgetPostes: [],
    budgetValidations: {},
    travaux: [],
    contacts: [],
  };
}

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('macopro_data_v1');
    if (!raw) return defaultData();
    const parsed = JSON.parse(raw);
    return Object.assign(defaultData(), parsed, {
      immeuble: Object.assign(defaultData().immeuble, parsed.immeuble || {}),
    });
  } catch (e) {
    console.error('Erreur de lecture des données', e);
    return defaultData();
  }
}

function saveData() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

let state = loadData();

/* ---------- Utils ---------- */

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Neutralise les caractères spéciaux (", <, &...) des textes saisis avant de les insérer dans le HTML.
function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function euro(n) {
  const v = Number(n) || 0;
  return v.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 });
}

function fmtDate(d) {
  if (!d) return '—';
  const [y, m, day] = d.split('-');
  if (!y || !m || !day) return d;
  return `${day}/${m}/${y}`;
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

// Ajoute des mois à une date ISO, en restant dans le mois visé (31/01 + 1 mois = 28 ou 29/02).
function addMonthsISO(iso, months) {
  const [y, m, d] = iso.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const year = Math.floor(total / 12);
  const month = total % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
}

function currentYear() {
  return state.selectedYear || new Date().getFullYear();
}

function distinctYears() {
  const years = new Set();
  state.appelsFonds.forEach((a) => years.add(Number(a.exercice)));
  state.budgetPostes.forEach((b) => years.add(Number(b.exercice)));
  years.add(new Date().getFullYear());
  return Array.from(years).sort((a, b) => b - a);
}

function appelStatut(a) {
  const du = Number(a.montantDu) || 0;
  const paye = Number(a.montantPaye) || 0;
  if (du > 0 && paye >= du) return 'payé';
  if (a.dateEcheance && a.dateEcheance < todayISO()) return 'en retard';
  return 'à venir';
}

// Les anciennes versions perdaient le marqueur autoCalc à la modification d'un appel :
// on reconnaît donc aussi les appels générés à leur libellé.
function isProvisionAuto(a, year) {
  if (Number(a.exercice) !== year || a.periode === 'Régularisation') return false;
  return !!a.autoCalc || /^Provision budget .* \(calcul auto\)$/.test(a.libelle || '');
}

function isRegulAuto(a, year) {
  if (Number(a.exercice) !== year + 1 || a.periode !== 'Régularisation') return false;
  return (a.autoCalc && a.autoCalcSourceYear === year) || a.libelle === `Régularisation provisions ${year}`;
}

function hasPaiement(a) {
  return Number(a.montantPaye) > 0 || !!a.datePaiement;
}

function lotName(lotId) {
  if (!lotId) return 'Charge générale';
  const lot = state.lots.find((l) => l.id === lotId);
  return lot ? lot.nom : '—';
}

function isBudgetValide(year) {
  return !!state.budgetValidations[year];
}

function statutBadge(statut) {
  const map = {
    'payé': 'badge-green',
    'en retard': 'badge-red',
    'à venir': 'badge-amber',
    'Voté': 'badge-blue',
    'En cours': 'badge-amber',
    'Terminé': 'badge-green',
    'Syndic': 'badge-violet',
    'Conseil syndical': 'badge-blue',
    'Prestataire': 'badge-amber',
    'Autre': 'badge-green',
    'Validé': 'badge-green',
    'Non validé': 'badge-amber',
  };
  const cls = map[statut] || 'badge-blue';
  return `<span class="badge ${cls}">${esc(statut)}</span>`;
}

/* ---------- Schémas des entités (formulaires génériques) ---------- */

const SCHEMAS = {
  appel: {
    title: 'un appel de fonds',
    collection: () => state.appelsFonds,
    fields: [
      { key: 'exercice', label: 'Exercice (année)', type: 'number', required: true, default: () => currentYear() },
      {
        key: 'periode',
        label: 'Période',
        type: 'select',
        options: () => {
          const base = ['T1', 'T2', 'T3', 'T4', 'Régularisation'];
          const extra = new Set();
          state.appelsFonds.forEach((a) => {
            if (a.periode && !base.includes(a.periode)) extra.add(a.periode);
          });
          return [...base, ...extra];
        },
        required: true,
        default: 'T1',
      },
      {
        key: 'lotId',
        label: 'Lot / appartement',
        type: 'select',
        options: () => [{ value: '', label: '— Charge générale (tous lots) —' }, ...state.lots.map((l) => ({ value: l.id, label: l.nom }))],
        default: '',
      },
      { key: 'libelle', label: 'Libellé', type: 'text', placeholder: 'Ex: Provision charges courantes' },
      { key: 'montantDu', label: 'Montant dû (€)', type: 'number', step: '0.01', required: true },
      { key: 'montantPaye', label: 'Montant payé (€)', type: 'number', step: '0.01', default: 0 },
      { key: 'dateEcheance', label: "Date d'échéance", type: 'date' },
      { key: 'datePaiement', label: 'Date de paiement', type: 'date' },
    ],
  },
  lot: {
    title: 'un lot / appartement',
    collection: () => state.lots,
    fields: [
      { key: 'nom', label: 'Nom / numéro de lot', type: 'text', required: true, placeholder: 'Ex: Appartement 3B' },
      { key: 'proprietaire', label: 'Propriétaire', type: 'text' },
      { key: 'tantiemes', label: 'Tantièmes', type: 'number' },
    ],
  },
  budget: {
    title: 'un poste budgétaire',
    collection: () => state.budgetPostes,
    fields: [
      { key: 'exercice', label: 'Exercice (année)', type: 'number', required: true, default: () => currentYear() },
      { key: 'poste', label: 'Poste de dépense', type: 'text', required: true, placeholder: 'Ex: Assurance immeuble' },
      { key: 'previsionnel', label: 'Budget prévisionnel (€)', type: 'number', step: '0.01', required: true },
      { key: 'realise', label: 'Dépense réalisée (€)', type: 'number', step: '0.01', default: 0 },
      { key: 'recuperable', label: 'Récupérable auprès des locataires', type: 'select', options: ['Oui', 'Non'], required: true, default: 'Oui' },
    ],
  },
  travaux: {
    title: 'des travaux',
    collection: () => state.travaux,
    fields: [
      { key: 'titre', label: 'Titre', type: 'text', required: true, placeholder: 'Ex: Ravalement de façade' },
      { key: 'description', label: 'Description', type: 'textarea' },
      { key: 'statut', label: 'Statut', type: 'select', options: ['Voté', 'En cours', 'Terminé'], required: true, default: 'Voté' },
      { key: 'coutVote', label: 'Coût voté (€)', type: 'number', step: '0.01' },
      { key: 'coutReel', label: 'Coût réel (€)', type: 'number', step: '0.01' },
      { key: 'dateVoteAG', label: 'Date de vote en AG', type: 'date' },
      { key: 'prestataire', label: 'Prestataire', type: 'text' },
    ],
  },
  contact: {
    title: 'un contact',
    collection: () => state.contacts,
    fields: [
      { key: 'type', label: 'Type', type: 'select', options: ['Syndic', 'Conseil syndical', 'Prestataire', 'Autre'], required: true, default: 'Prestataire' },
      { key: 'nom', label: 'Nom', type: 'text', required: true },
      { key: 'telephone', label: 'Téléphone', type: 'text' },
      { key: 'email', label: 'Email', type: 'text' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
  },
};

/* ---------- Modal générique ---------- */

const modalOverlay = document.getElementById('modalOverlay');
const modalTitle = document.getElementById('modalTitle');
const modalForm = document.getElementById('modalForm');
let modalContext = null; // { entityType, id }

function fieldValue(field, record) {
  if (record && record[field.key] !== undefined) return record[field.key];
  if (typeof field.default === 'function') return field.default();
  if (field.default !== undefined) return field.default;
  return '';
}

function resolveOptions(field) {
  const raw = typeof field.options === 'function' ? field.options() : field.options;
  return raw.map((o) => (typeof o === 'object' ? o : { value: o, label: o }));
}

function renderField(field, record) {
  const value = fieldValue(field, record);
  const req = field.required ? 'required' : '';
  const id = `f_${field.key}`;
  let control = '';
  if (field.type === 'select') {
    const opts = resolveOptions(field)
      .map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(value) ? 'selected' : ''}>${esc(o.label)}</option>`)
      .join('');
    control = `<select class="input" id="${id}" name="${field.key}" ${req}>${opts}</select>`;
  } else if (field.type === 'textarea') {
    control = `<textarea class="input" id="${id}" name="${field.key}" ${req}>${esc(value)}</textarea>`;
  } else {
    const step = field.step ? `step="${field.step}"` : '';
    const placeholder = field.placeholder ? `placeholder="${field.placeholder}"` : '';
    control = `<input class="input" type="${field.type}" id="${id}" name="${field.key}" value="${esc(value)}" ${step} ${placeholder} ${req} />`;
  }
  return `<div class="field"><label for="${id}">${field.label}</label>${control}</div>`;
}

function openEntityModal(entityType, id, presets) {
  const schema = SCHEMAS[entityType];
  const record = id ? schema.collection().find((r) => r.id === id) : presets || null;
  modalContext = { entityType, id };
  modalTitle.textContent = id ? `Modifier ${schema.title}` : `Ajouter ${schema.title}`;
  modalForm.innerHTML =
    schema.fields.map((f) => renderField(f, record)).join('') +
    `<div class="modal-actions">
      <button type="button" class="btn btn-ghost" id="modalCancel">Annuler</button>
      <button type="submit" class="btn btn-primary">Enregistrer</button>
    </div>`;
  document.getElementById('modalCancel').addEventListener('click', closeModal);
  showModal();
}

function showModal() {
  modalOverlay.classList.add('open');
  document.body.classList.add('modal-open');
  modalOverlay.querySelector('.modal').scrollTop = 0;
}

function closeModal() {
  modalOverlay.classList.remove('open');
  document.body.classList.remove('modal-open');
  modalContext = null;
  modalForm.innerHTML = '';
}

document.getElementById('modalClose').addEventListener('click', closeModal);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalContext) closeModal();
});
modalOverlay.addEventListener('click', (e) => {
  if (e.target === modalOverlay) closeModal();
});

function openBudgetCopyModal(sourceYear) {
  modalContext = { special: 'copyBudget', sourceYear };
  modalTitle.textContent = `Créer le budget ${sourceYear + 1} à partir de ${sourceYear}`;
  modalForm.innerHTML = `
    <div class="field">
      <label for="f_targetYear">Année cible</label>
      <input class="input" type="number" id="f_targetYear" name="targetYear" value="${sourceYear + 1}" required />
    </div>
    <div class="field">
      <label for="f_inflation">Ajustement à appliquer sur le prévisionnel (%)</label>
      <input class="input" type="number" step="0.1" id="f_inflation" name="inflation" value="0" />
    </div>
    <p class="page-subtitle">Chaque poste de ${sourceYear} est repris avec son prévisionnel majoré de ce taux (0 = identique) ; le réalisé repart à zéro.</p>
    <div class="modal-actions">
      <button type="button" class="btn btn-ghost" id="modalCancel">Annuler</button>
      <button type="submit" class="btn btn-primary">Créer le budget</button>
    </div>
  `;
  document.getElementById('modalCancel').addEventListener('click', closeModal);
  showModal();
}

function openAutoCalcModal(year) {
  const basisYear = year - 1;
  const postesBasis = state.budgetPostes.filter((b) => Number(b.exercice) === basisYear);
  const realiseComplet = postesBasis.length > 0 && postesBasis.every((b) => Number(b.realise) > 0);
  modalContext = { special: 'autoCalcAppels', year };
  modalTitle.textContent = `Calcul automatique des appels de fonds — ${year}`;
  modalForm.innerHTML = `
    <div class="field">
      <label for="f_base">Base de calcul (année ${basisYear})</label>
      <select class="input" id="f_base" name="base">
        <option value="previsionnel" selected>Prévisionnel ${basisYear}</option>
        <option value="realise" ${realiseComplet ? '' : 'disabled'}>Réalisé ${basisYear}${realiseComplet ? '' : ' (indisponible)'}</option>
      </select>
    </div>
    <div class="field">
      <label for="f_nbAppels">Nombre d'appels dans l'année</label>
      <input class="input" type="number" id="f_nbAppels" name="nbAppels" value="4" min="1" max="12" required />
    </div>
    <div class="field">
      <label for="f_premiereEcheance">Date de la première échéance</label>
      <input class="input" type="date" id="f_premiereEcheance" name="premiereEcheance" value="${year}-01-01" required />
    </div>
    <div class="field">
      <label for="f_regul">Reporter l'écart d'arrondi en régularisation sur ${year + 1} ?</label>
      <select class="input" id="f_regul" name="regul">
        <option value="Oui" selected>Oui</option>
        <option value="Non">Non</option>
      </select>
    </div>
    <p class="page-subtitle">${
      realiseComplet
        ? `Le réalisé ${basisYear} est renseigné pour tous les postes : tu peux baser le calcul sur le réalisé (dépenses effectives) plutôt que sur le prévisionnel voté.`
        : `Le réalisé ${basisYear} n'est pas renseigné pour tous les postes budgétaires : seule la base « Prévisionnel » est disponible pour l'instant.`
    } Le montant est proraté aux tantièmes de chaque lot, puis arrondi automatiquement au multiple de 50 ou 100 le plus adapté ; le dernier appel absorbe le plus gros de l'arrondi et l'écart restant est reporté en régularisation sur ${year + 1}. Si des appels générés par ce calcul existent déjà pour ${year} (ou la régularisation pour ${year + 1}), leur montant est simplement mis à jour — les montants déjà payés et les dates d'échéance déjà renseignées sont conservés. Les échéances suivantes sont réparties régulièrement sur 12 mois ; la régularisation est datée un an après la première échéance.</p>
    <div class="modal-actions">
      <button type="button" class="btn btn-ghost" id="modalCancel">Annuler</button>
      <button type="submit" class="btn btn-primary">Générer les appels</button>
    </div>
  `;
  document.getElementById('modalCancel').addEventListener('click', closeModal);
  showModal();
}

modalForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!modalContext) return;

  if (modalContext.special === 'autoCalcAppels') {
    const { year } = modalContext;
    const basisYear = year - 1;
    const fd = new FormData(modalForm);
    const nbAppels = Math.max(1, Math.round(Number(fd.get('nbAppels')) || 1));
    const regul = fd.get('regul') === 'Oui';
    const premiereEcheance = fd.get('premiereEcheance') || `${year}-01-01`;
    const baseChoice = fd.get('base') === 'realise' ? 'realise' : 'previsionnel';

    const postesBasis = state.budgetPostes.filter((b) => Number(b.exercice) === basisYear);
    if (baseChoice === 'realise' && !postesBasis.every((b) => Number(b.realise) > 0)) {
      alert(`Le réalisé ${basisYear} n'est pas renseigné pour tous les postes budgétaires. Complète-le dans l'onglet Budget / Réalisé, ou choisis la base « Prévisionnel ».`);
      return;
    }
    const totalBudgetBasis = postesBasis.reduce((s, b) => s + (Number(b[baseChoice]) || 0), 0);
    if (postesBasis.length === 0 || totalBudgetBasis <= 0) {
      alert(`Aucun budget ${baseChoice === 'realise' ? 'réalisé' : 'prévisionnel'} renseigné pour ${basisYear} (base de calcul des appels ${year}). Ajoute-le d'abord dans l'onglet Budget / Réalisé.`);
      return;
    }

    const totalTantiemesAll = totalTantiemesCount();
    const lotsAvecTantiemes = state.lots.filter((l) => Number(l.tantiemes) > 0);
    if (totalTantiemesAll <= 0 || lotsAvecTantiemes.length === 0) {
      alert("Renseigne les tantièmes des lots (Paramètres) avant de lancer le calcul automatique.");
      return;
    }

    let periodeLabels;
    if (nbAppels === 4) periodeLabels = ['T1', 'T2', 'T3', 'T4'];
    else if (nbAppels === 2) periodeLabels = ['S1', 'S2'];
    else if (nbAppels === 1) periodeLabels = ['Provision annuelle'];
    else periodeLabels = Array.from({ length: nbAppels }, (_, i) => `Appel ${i + 1}`);

    const floorNearest = (x, step) => Math.floor(x / step) * step;
    let createdCount = 0;
    let updatedCount = 0;

    // Appels d'un calcul précédent dont la période n'existe plus (ex : passage de 4 à 2 appels).
    const lotIds = new Set(lotsAvecTantiemes.map((l) => l.id));
    const perimes = state.appelsFonds.filter((a) => lotIds.has(a.lotId) && isProvisionAuto(a, year) && !periodeLabels.includes(a.periode));
    const perimesPayes = perimes.filter(hasPaiement);
    if (perimesPayes.length > 0) {
      alert(
        `Impossible de changer le nombre d'appels pour ${year} : ${perimesPayes.length} appel(s) de l'ancien découpage ont déjà un paiement enregistré (${[...new Set(perimesPayes.map((a) => a.periode))].join(', ')}). Garde le même nombre d'appels, ou modifie d'abord ces appels. Rien n'a été changé.`
      );
      return;
    }
    const aRetirer = new Set(perimes);

    // Retrouve l'appel à mettre à jour ; les doublons sans paiement sont retirés, ceux avec paiement jamais.
    const reprendre = (candidats) => {
      const garde = candidats.find(hasPaiement) || candidats[0];
      candidats.forEach((a) => {
        if (a !== garde && !hasPaiement(a)) aRetirer.add(a);
      });
      return garde;
    };

    lotsAvecTantiemes.forEach((lot) => {
      const quotePart = Number(lot.tantiemes) / totalTantiemesAll;
      const montantAnnuel = totalBudgetBasis * quotePart;
      const arrondi = montantAnnuel / nbAppels >= 500 ? 100 : 50;
      const base = Math.max(0, floorNearest(montantAnnuel / nbAppels, arrondi));
      let cumul = 0;
      periodeLabels.forEach((label, idx) => {
        const isLast = idx === periodeLabels.length - 1;
        // Le dernier appel est lui aussi arrondi à l'inférieur : les provisions ne dépassent
        // jamais le budget prorata, donc l'écart reporté en régularisation reste toujours positif.
        const montant = isLast ? Math.max(0, floorNearest(montantAnnuel - cumul, arrondi)) : base;
        cumul += montant;
        const libelle = `Provision budget ${baseChoice === 'realise' ? 'réalisé' : 'prévisionnel'} ${basisYear} (calcul auto)`;
        const dateEcheance = addMonthsISO(premiereEcheance, Math.floor((idx * 12) / periodeLabels.length));
        const existing = reprendre(state.appelsFonds.filter((a) => a.lotId === lot.id && a.periode === label && isProvisionAuto(a, year)));
        if (existing) {
          existing.montantDu = montant;
          existing.libelle = libelle;
          existing.autoCalc = true;
          if (!existing.dateEcheance) existing.dateEcheance = dateEcheance;
          updatedCount++;
        } else {
          state.appelsFonds.push({
            id: uid(),
            exercice: year,
            periode: label,
            lotId: lot.id,
            libelle,
            montantDu: montant,
            montantPaye: 0,
            dateEcheance,
            datePaiement: '',
            autoCalc: true,
          });
          createdCount++;
        }
      });

      const ecart = Math.round((montantAnnuel - cumul) * 100) / 100;
      const regulsExistantes = state.appelsFonds.filter((a) => a.lotId === lot.id && isRegulAuto(a, year));
      if (regul && ecart >= 0.01) {
        const libelleRegul = `Régularisation provisions ${year}`;
        const dateRegul = addMonthsISO(premiereEcheance, 12);
        const existingRegul = reprendre(regulsExistantes);
        if (existingRegul) {
          existingRegul.montantDu = ecart;
          existingRegul.libelle = libelleRegul;
          existingRegul.autoCalc = true;
          existingRegul.autoCalcSourceYear = year;
          if (!existingRegul.dateEcheance) existingRegul.dateEcheance = dateRegul;
          updatedCount++;
        } else {
          state.appelsFonds.push({
            id: uid(),
            exercice: year + 1,
            periode: 'Régularisation',
            lotId: lot.id,
            libelle: libelleRegul,
            montantDu: ecart,
            montantPaye: 0,
            dateEcheance: dateRegul,
            datePaiement: '',
            autoCalc: true,
            autoCalcSourceYear: year,
          });
          createdCount++;
        }
      } else {
        // Plus de régularisation à reporter : on retire celle d'un calcul précédent si elle n'est pas payée.
        regulsExistantes.filter((a) => !hasPaiement(a)).forEach((a) => aRetirer.add(a));
      }
    });
    state.appelsFonds = state.appelsFonds.filter((a) => !aRetirer.has(a));

    const lotsSansTantiemes = state.lots.length - lotsAvecTantiemes.length;
    saveData();
    closeModal();
    renderAll();
    alert(
      `Calcul automatique pour ${year} (base : ${baseChoice === 'realise' ? 'réalisé' : 'prévisionnel'} ${basisYear}) : ${createdCount} appel(s) créé(s), ${updatedCount} appel(s) mis à jour${aRetirer.size ? `, ${aRetirer.size} ancien(s) appel(s) non payé(s) retiré(s)` : ''}` +
        `${regul ? ` (régularisation reportée sur ${year + 1})` : ''}.` +
        (lotsSansTantiemes > 0 ? ` (${lotsSansTantiemes} lot(s) sans tantièmes renseignés ont été ignorés.)` : '')
    );
    return;
  }

  if (modalContext.special === 'copyBudget') {
    const { sourceYear } = modalContext;
    const fd = new FormData(modalForm);
    const targetYear = Number(fd.get('targetYear'));
    const inflation = Number(fd.get('inflation')) || 0;
    const sourcePostes = state.budgetPostes.filter((b) => Number(b.exercice) === sourceYear);
    if (sourcePostes.length === 0) {
      alert(`Aucun poste budgétaire pour ${sourceYear} à copier.`);
      return;
    }
    const targetHasPostes = state.budgetPostes.some((b) => Number(b.exercice) === targetYear);
    if (targetHasPostes && !confirm(`Le budget ${targetYear} contient déjà des postes. Ajouter les postes copiés en plus des postes existants ?`)) {
      return;
    }
    sourcePostes.forEach((b) => {
      state.budgetPostes.push({
        id: uid(),
        exercice: targetYear,
        poste: b.poste,
        previsionnel: Math.round((Number(b.previsionnel) || 0) * (1 + inflation / 100) * 100) / 100,
        realise: 0,
        recuperable: b.recuperable || 'Oui',
      });
    });
    state.selectedYear = targetYear;
    saveData();
    closeModal();
    renderAll();
    return;
  }

  const { entityType, id } = modalContext;
  const schema = SCHEMAS[entityType];
  const formData = new FormData(modalForm);
  const record = {};
  schema.fields.forEach((f) => {
    let v = formData.get(f.key);
    if (f.type === 'number') v = v === '' ? '' : Number(v);
    record[f.key] = v;
  });

  if (id) {
    const idx = schema.collection().findIndex((r) => r.id === id);
    // On part de l'existant pour garder les champs absents du formulaire (ex : autoCalc).
    schema.collection()[idx] = Object.assign({}, schema.collection()[idx], record);
  } else {
    record.id = uid();
    schema.collection().push(record);
  }
  saveData();
  closeModal();
  renderAll();
});

function deleteEntity(entityType, id) {
  const schema = SCHEMAS[entityType];
  if (entityType === 'lot') {
    deleteLot(id);
    return;
  }
  if (!confirm('Supprimer cet élément ?')) return;
  const arr = schema.collection();
  const idx = arr.findIndex((r) => r.id === id);
  if (idx > -1) arr.splice(idx, 1);
  saveData();
  renderAll();
}

function deleteLot(id) {
  const lot = state.lots.find((l) => l.id === id);
  if (!lot) return;
  const appels = state.appelsFonds.filter((a) => a.lotId === id);
  const totalPaye = appels.reduce((s, a) => s + (Number(a.montantPaye) || 0), 0);
  const message =
    appels.length === 0
      ? `Supprimer le lot « ${lot.nom} » ?`
      : `Supprimer le lot « ${lot.nom} » supprimera aussi définitivement ses ${appels.length} appel(s) de fonds, tous exercices confondus, dont ${euro(totalPaye)} de paiements enregistrés. Cette action est irréversible : exporte d'abord une sauvegarde si tu veux garder l'historique. Continuer ?`;
  if (!confirm(message)) return;
  state.lots = state.lots.filter((l) => l.id !== id);
  state.appelsFonds = state.appelsFonds.filter((a) => a.lotId !== id);
  saveData();
  renderAll();
}

/* ---------- Navigation ---------- */

function openTab(tab) {
  document.querySelectorAll('[data-tab]').forEach((b) => {
    const active = b.dataset.tab === tab;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tab}`));
  window.scrollTo(0, 0);
}

document.querySelectorAll('[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => openTab(btn.dataset.tab));
});

/* ---------- Tableaux ---------- */

// Sur téléphone, chaque ligne devient une fiche : chaque cellule porte alors le nom de sa colonne.
function tableHTML(headers, rows) {
  const labelled = rows.map((row) => {
    let i = 0;
    return row.replace(/<td/g, () => `<td data-label="${esc(headers[i++] || '')}"`);
  });
  return `<table class="data-table"><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${labelled.join('')}</tbody></table>`;
}

function rowActionsHTML(type, id) {
  return `<td class="cell-actions"><div class="row-actions">
    <button class="btn btn-ghost btn-sm" data-action="edit" data-type="${type}" data-id="${esc(id)}">Modifier</button>
    <button class="btn btn-danger-ghost btn-sm" data-action="delete" data-type="${type}" data-id="${esc(id)}">Supprimer</button>
  </div></td>`;
}

function sub(text) {
  return text ? `<span class="sub">${esc(text)}</span>` : '';
}

/* ---------- Dashboard ---------- */

function totalTantiemesCount() {
  const fromImmeuble = Number(state.immeuble.totalTantiemes) || 0;
  if (fromImmeuble > 0) return fromImmeuble;
  return state.lots.reduce((s, l) => s + (Number(l.tantiemes) || 0), 0);
}

function dashboardLotSelectHTML() {
  const selected = state.dashboardLotId || (state.lots[0] && state.lots[0].id) || '';
  const opts = state.lots.map((l) => `<option value="${esc(l.id)}" ${l.id === selected ? 'selected' : ''}>${esc(l.nom)}</option>`).join('');
  return `<select class="year-select" id="dashboardLotSelect" aria-label="Appartement">${opts}</select>`;
}

function renderDashboard() {
  const el = document.getElementById('tab-dashboard');
  const year = currentYear();
  const mode = state.dashboardMode || 'global';

  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Accueil</h1>
        <p class="page-subtitle">${esc(state.immeuble.nom || 'Ma copropriété')} — exercice ${year}</p>
      </div>
      <div class="header-actions">
        <div class="view-toggle">
          <button type="button" class="toggle-btn ${mode === 'global' ? 'active' : ''}" id="modeGlobalBtn">Copropriété</button>
          <button type="button" class="toggle-btn ${mode === 'lot' ? 'active' : ''}" id="modeLotBtn">Par appartement</button>
        </div>
        ${mode === 'lot' && state.lots.length ? dashboardLotSelectHTML() : ''}
        ${yearSelectHTML()}
      </div>
    </div>
    <div id="dashboardBody"></div>
  `;

  document.getElementById('modeGlobalBtn').addEventListener('click', () => {
    state.dashboardMode = 'global';
    saveData();
    renderDashboard();
  });
  document.getElementById('modeLotBtn').addEventListener('click', () => {
    state.dashboardMode = 'lot';
    if (!state.dashboardLotId && state.lots.length) state.dashboardLotId = state.lots[0].id;
    saveData();
    renderDashboard();
  });

  const body = document.getElementById('dashboardBody');
  if (mode === 'lot') {
    if (state.lots.length === 0) {
      body.innerHTML = `<div class="card"><div class="empty-state">Aucun lot enregistré. Ajoute des appartements dans Paramètres pour activer la vue par appartement.</div></div>`;
    } else {
      renderDashboardLot(body, year, state.dashboardLotId || state.lots[0].id);
    }
  } else {
    renderDashboardGlobal(body, year);
  }
}

function renderDashboardGlobal(container, year) {
  const appels = state.appelsFonds.filter((a) => Number(a.exercice) === year);
  const totalDu = appels.reduce((s, a) => s + (Number(a.montantDu) || 0), 0);
  const totalPaye = appels.reduce((s, a) => s + (Number(a.montantPaye) || 0), 0);
  const resteAPayer = totalDu - totalPaye;
  const enRetard = appels.filter((a) => appelStatut(a) === 'en retard').length;

  const budgets = state.budgetPostes.filter((b) => Number(b.exercice) === year);
  const totalPrev = budgets.reduce((s, b) => s + (Number(b.previsionnel) || 0), 0);
  const totalRealise = budgets.reduce((s, b) => s + (Number(b.realise) || 0), 0);
  const ecart = totalRealise - totalPrev;

  const travauxEnCours = state.travaux.filter((t) => t.statut === 'En cours');
  const travauxVotesNonTermines = state.travaux.filter((t) => t.statut !== 'Terminé');
  const totalCoutVoteEnCours = travauxVotesNonTermines.reduce((s, t) => s + (Number(t.coutVote) || 0), 0);

  container.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card kpi-hero">
        <div class="kpi-label">Reste à payer (${year})</div>
        <div class="kpi-value">${euro(resteAPayer)}</div>
        <div class="progress-track"><div class="progress-fill" style="width:${totalDu > 0 ? Math.min(100, (totalPaye / totalDu) * 100) : 0}%"></div></div>
        <div class="kpi-sub">${euro(totalPaye)} payé sur ${euro(totalDu)} dû</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Appels en retard</div>
        <div class="kpi-value ${enRetard > 0 ? 'neg' : ''}">${enRetard}</div>
        <div class="kpi-sub">sur ${appels.length} appel(s) pour ${year}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Écart budget vs réalisé</div>
        <div class="kpi-value ${ecart > 0 ? 'neg' : ''}">${ecart > 0 ? '+' : ''}${euro(ecart)}</div>
        <div class="kpi-sub">${euro(totalRealise)} réalisé / ${euro(totalPrev)} prévu</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Travaux en cours</div>
        <div class="kpi-value">${travauxEnCours.length}</div>
        <div class="kpi-sub">${euro(totalCoutVoteEnCours)} votés (hors travaux terminés)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Lots suivis</div>
        <div class="kpi-value">${state.lots.length}</div>
        <div class="kpi-sub">${state.immeuble.nbLots ? 'sur ' + esc(state.immeuble.nbLots) + ' lot(s) dans l’immeuble' : 'Nombre total de lots non renseigné'}</div>
      </div>
    </div>

    <div class="card">
      <div class="card-title">Reste à payer par lot (${year})</div>
      ${renderLotsSummaryTable(year)}
    </div>

    <div class="card">
      <div class="card-title">Prochains appels de fonds non soldés</div>
      ${renderMiniAppelsList(appels)}
    </div>

    <div class="card">
      <div class="card-title">Travaux à suivre</div>
      ${renderMiniTravauxList(travauxVotesNonTermines)}
    </div>
  `;
}

function renderLotsSummaryTable(year) {
  if (state.lots.length === 0) {
    return `<div class="empty-state">Aucun lot enregistré. Ajoute des appartements dans Paramètres pour voir le détail par lot.</div>`;
  }
  const rows = state.lots
    .map((l) => {
      const appelsLot = state.appelsFonds.filter((a) => Number(a.exercice) === year && a.lotId === l.id);
      const du = appelsLot.reduce((s, a) => s + (Number(a.montantDu) || 0), 0);
      const paye = appelsLot.reduce((s, a) => s + (Number(a.montantPaye) || 0), 0);
      const reste = du - paye;
      const enRetard = appelsLot.some((a) => appelStatut(a) === 'en retard');
      const statut = enRetard ? 'en retard' : reste <= 0 && du > 0 ? 'payé' : 'à venir';
      return `<tr class="has-status">
        <td class="cell-main">${esc(l.nom)}${sub(l.proprietaire)}</td>
        <td>${euro(du)}</td>
        <td>${euro(paye)}</td>
        <td class="${reste > 0 ? 'neg' : ''}">${euro(reste)}</td>
        <td class="cell-status">${statutBadge(statut)}</td>
      </tr>`;
    });
  return tableHTML(['Lot', 'Dû', 'Payé', 'Reste', 'Statut'], rows);
}

function renderDashboardLot(container, year, lotId) {
  const lot = state.lots.find((l) => l.id === lotId);
  if (!lot) {
    container.innerHTML = `<div class="card"><div class="empty-state">Lot introuvable.</div></div>`;
    return;
  }

  const appels = state.appelsFonds.filter((a) => Number(a.exercice) === year && a.lotId === lotId);
  const totalDu = appels.reduce((s, a) => s + (Number(a.montantDu) || 0), 0);
  const totalPaye = appels.reduce((s, a) => s + (Number(a.montantPaye) || 0), 0);
  const resteAPayer = totalDu - totalPaye;
  const enRetard = appels.filter((a) => appelStatut(a) === 'en retard').length;

  const totalTantiemesAll = totalTantiemesCount();
  const quotePart = totalTantiemesAll > 0 && lot.tantiemes ? (Number(lot.tantiemes) / totalTantiemesAll) * 100 : null;

  const budgets = state.budgetPostes.filter((b) => Number(b.exercice) === year);
  const totalRealiseGlobal = budgets.reduce((s, b) => s + (Number(b.realise) || 0), 0);
  const quotePartBudget = quotePart !== null ? (totalRealiseGlobal * quotePart) / 100 : null;

  const travauxVotesNonTermines = state.travaux.filter((t) => t.statut !== 'Terminé');
  const totalCoutVoteGlobal = travauxVotesNonTermines.reduce((s, t) => s + (Number(t.coutVote) || 0), 0);
  const quotePartTravaux = quotePart !== null ? (totalCoutVoteGlobal * quotePart) / 100 : null;

  container.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card kpi-hero">
        <div class="kpi-label">Reste à payer</div>
        <div class="kpi-value">${euro(resteAPayer)}</div>
        <div class="progress-track"><div class="progress-fill" style="width:${totalDu > 0 ? Math.min(100, (totalPaye / totalDu) * 100) : 0}%"></div></div>
        <div class="kpi-sub">${euro(totalPaye)} payé sur ${euro(totalDu)} dû</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Appels en retard</div>
        <div class="kpi-value ${enRetard > 0 ? 'neg' : ''}">${enRetard}</div>
        <div class="kpi-sub">sur ${appels.length} appel(s) pour ${year}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Quote-part</div>
        <div class="kpi-value">${quotePart !== null ? quotePart.toFixed(2).replace('.', ',') + ' %' : 'non renseignée'}</div>
        <div class="kpi-sub">${lot.tantiemes ? esc(lot.tantiemes) + ' tantièmes' : 'Tantièmes non renseignés'}${totalTantiemesAll ? ' / ' + totalTantiemesAll : ''}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Quote-part budget (estimée)</div>
        <div class="kpi-value">${quotePartBudget !== null ? euro(quotePartBudget) : '—'}</div>
        <div class="kpi-sub">sur ${euro(totalRealiseGlobal)} réalisé pour la copropriété</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Quote-part travaux en cours (estimée)</div>
        <div class="kpi-value">${quotePartTravaux !== null ? euro(quotePartTravaux) : '—'}</div>
        <div class="kpi-sub">sur ${euro(totalCoutVoteGlobal)} votés pour la copropriété</div>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        ${esc(lot.nom)} — appels de fonds ${year}
      </div>
      ${renderLotAppelsTable(appels)}
      <div class="lot-tools">
        <button class="btn btn-ghost btn-sm" id="printLotBtn">Relevé PDF</button>
        <button class="btn btn-primary btn-sm" id="addAppelForLotBtn">Ajouter un appel</button>
      </div>
    </div>
  `;

  document.getElementById('addAppelForLotBtn').addEventListener('click', () => openEntityModal('appel', null, { lotId: lot.id, exercice: year }));
  document.getElementById('printLotBtn').addEventListener('click', () => printLotReport(lot.id, year));
}

function renderLotAppelsTable(appels) {
  if (appels.length === 0) return `<div class="empty-state">Aucun appel de fonds sur cet exercice.</div>`;
  const rows = appels
    .slice()
    .sort(comparePeriodes)
    .map(
      (a) => `<tr class="has-status">
        <td class="cell-main">${esc(a.periode || '—')}${sub(a.libelle)}</td>
        <td>${euro(a.montantDu)}</td>
        <td>${euro(a.montantPaye)}</td>
        <td>${fmtDate(a.dateEcheance)}</td>
        <td class="cell-status">${statutBadge(appelStatut(a))}</td>
        ${rowActionsHTML('appel', a.id)}
      </tr>`
    );
  return tableHTML(['Période', 'Montant dû', 'Montant payé', 'Échéance', 'Statut', ''], rows);
}

// « Appel 2 » avant « Appel 10 »
function comparePeriodes(a, b) {
  return (a.periode || '').localeCompare(b.periode || '', 'fr', { numeric: true });
}

function renderMiniAppelsList(appels) {
  const unpaid = appels.filter((a) => appelStatut(a) !== 'payé');
  if (unpaid.length === 0) return `<div class="empty-state">Rien à signaler : aucun appel de fonds en attente cette année.</div>`;
  const visibles = 6;
  const rows = unpaid
    // Les appels sans échéance passent après les autres.
    .sort((a, b) => (a.dateEcheance || '9999').localeCompare(b.dateEcheance || '9999'))
    .map(
      (a, i) => `<tr class="has-status" ${i >= visibles ? 'hidden' : ''}>
        <td class="cell-main">${esc(lotName(a.lotId))}${sub(`${a.periode || '—'} — ${a.libelle || 'Appel de fonds'}`)}</td>
        <td>${fmtDate(a.dateEcheance)}</td>
        <td>${euro((Number(a.montantDu) || 0) - (Number(a.montantPaye) || 0))}</td>
        <td class="cell-status">${statutBadge(appelStatut(a))}</td>
      </tr>`
    );
  const reste = rows.length - visibles;
  return (
    tableHTML(['Lot et appel', 'Échéance', 'Reste dû', 'Statut'], rows) +
    (reste > 0 ? `<button type="button" class="btn btn-ghost more-btn" data-action="show-more">Afficher ${reste > 1 ? `les ${reste} autres` : 'le dernier'}</button>` : '')
  );
}

function renderMiniTravauxList(travaux) {
  if (travaux.length === 0) return `<div class="empty-state">Aucuns travaux votés ou en cours actuellement.</div>`;
  const rows = travaux.map(
    (t) => `<tr class="has-status">
        <td class="cell-main">${esc(t.titre)}</td>
        <td>${euro(t.coutVote)}</td>
        <td>${esc(t.prestataire || '—')}</td>
        <td class="cell-status">${statutBadge(t.statut)}</td>
      </tr>`
  );
  return tableHTML(['Travaux', 'Coût voté', 'Prestataire', 'Statut'], rows);
}

function yearSelectHTML() {
  const years = distinctYears();
  const opts = years.map((y) => `<option value="${y}" ${y === currentYear() ? 'selected' : ''}>${y}</option>`).join('');
  return `<select class="year-select" id="yearSelect" aria-label="Exercice">${opts}</select>`;
}

/* ---------- Charges & appels de fonds ---------- */

function lotFilterHTML() {
  const opts =
    `<option value="">Tous les lots</option>` +
    state.lots
      .map((l) => `<option value="${esc(l.id)}" ${l.id === state.selectedLotFilter ? 'selected' : ''}>${esc(l.nom)}</option>`)
      .join('');
  return `<select class="year-select" id="lotFilterSelect" aria-label="Filtrer par lot">${opts}</select>`;
}

// Lots dépliés ou repliés à la main pendant la visite. Par défaut : dépliés sur grand écran
// ou quand un seul lot est affiché, repliés sur téléphone pour garder une liste courte.
const lotsDeplies = new Map();

function lotDeplie(key, seul) {
  if (lotsDeplies.has(key)) return lotsDeplies.get(key);
  return seul || window.matchMedia('(min-width: 900px)').matches;
}

function chargesLotCardHTML(title, subtitle, appelsGroupe, lotIdPreset, canAdd = true, seul = false) {
  const totalDu = appelsGroupe.reduce((s, a) => s + (Number(a.montantDu) || 0), 0);
  const totalPaye = appelsGroupe.reduce((s, a) => s + (Number(a.montantPaye) || 0), 0);
  const reste = totalDu - totalPaye;
  const enRetard = appelsGroupe.some((a) => appelStatut(a) === 'en retard');
  const key = lotIdPreset || title;
  return `
    <details class="card lot-card" data-key="${esc(key)}" ${lotDeplie(key, seul) ? 'open' : ''}>
      <summary>
        <div class="lot-id"><div class="lot-name">${esc(title)}</div>${sub(subtitle)}</div>
        <div class="lot-rest ${reste > 0 ? 'neg' : ''}">${euro(reste)}<span class="sub">${enRetard ? statutBadge('en retard') : 'reste à payer'}</span></div>
      </summary>
      <div class="lot-body">
        <p class="page-subtitle">Dû ${euro(totalDu)}, payé ${euro(totalPaye)}</p>
        ${renderLotAppelsTable(appelsGroupe)}
        <div class="lot-tools">
          ${lotIdPreset ? `<button class="btn btn-ghost btn-sm" data-action="print-lot" data-lot-id="${esc(lotIdPreset)}">Relevé PDF</button>` : ''}
          ${canAdd ? `<button class="btn btn-ghost btn-sm" data-action="add-appel-for-lot" data-lot-id="${esc(lotIdPreset)}">Ajouter un appel</button>` : ''}
        </div>
      </div>
    </details>
  `;
}

function renderCharges() {
  const el = document.getElementById('tab-charges');
  const year = currentYear();
  const appelsAnnee = state.appelsFonds.filter((a) => Number(a.exercice) === year);
  const appelsFiltres = appelsAnnee.filter((a) => !state.selectedLotFilter || a.lotId === state.selectedLotFilter);

  const totalDu = appelsFiltres.reduce((s, a) => s + (Number(a.montantDu) || 0), 0);
  const totalPaye = appelsFiltres.reduce((s, a) => s + (Number(a.montantPaye) || 0), 0);

  const lotsAffiches = state.selectedLotFilter ? state.lots.filter((l) => l.id === state.selectedLotFilter) : state.lots;
  const chargeGenerale = appelsFiltres.filter((a) => !a.lotId);
  // Appels laissés par des lots supprimés avec une ancienne version : comptés dans le total, donc affichés.
  const orphelins = appelsFiltres.filter((a) => a.lotId && !state.lots.some((l) => l.id === a.lotId));

  const cards =
    lotsAffiches
      .map((lot) => {
        const appelsLot = appelsFiltres.filter((a) => a.lotId === lot.id);
        return chargesLotCardHTML(lot.nom, lot.proprietaire || 'Propriétaire non renseigné', appelsLot, lot.id, true, lotsAffiches.length === 1);
      })
      .join('') + (chargeGenerale.length > 0 ? chargesLotCardHTML('Charges générales', 'Non affectées à un lot précis', chargeGenerale, '') : '') +
    (orphelins.length > 0 ? chargesLotCardHTML('Lots supprimés', 'Appels rattachés à un lot qui n’existe plus', orphelins, '', false) : '');

  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Appels de fonds</h1>
        <p class="page-subtitle">Total dû ${euro(totalDu)} — total payé ${euro(totalPaye)} pour ${year}${state.selectedLotFilter ? ` — lot : ${esc(lotName(state.selectedLotFilter))}` : ''}</p>
      </div>
      <div class="header-actions">
        ${yearSelectHTML()}
        ${lotFilterHTML()}
        <button class="btn btn-ghost" id="autoCalcBtn">Calcul automatique</button>
        <button class="btn btn-primary" id="addAppelBtn">Ajouter un appel de fonds</button>
      </div>
    </div>
    ${
      lotsAffiches.length === 0 && chargeGenerale.length === 0 && orphelins.length === 0
        ? `<div class="card"><div class="empty-state">Aucun lot enregistré et aucune charge générale pour ${year}. Ajoute des lots dans Paramètres, un appel manuellement, ou utilise le calcul automatique pour les générer à partir du budget ${year - 1} et des tantièmes.</div></div>`
        : cards
    }
    <div class="danger-zone">
      <button class="btn btn-danger-ghost" id="deleteAllAppelsBtn" ${appelsAnnee.length === 0 ? 'disabled' : ''}>Supprimer tous les appels de ${year}</button>
    </div>
  `;

  document.getElementById('addAppelBtn').addEventListener('click', () => openEntityModal('appel'));
  document.getElementById('autoCalcBtn').addEventListener('click', () => openAutoCalcModal(year));
  document.getElementById('deleteAllAppelsBtn').addEventListener('click', () => {
    if (appelsAnnee.length === 0) return;
    if (!confirm(`Supprimer les ${appelsAnnee.length} appel(s) de fonds de ${year} (tous lots confondus) ? Cette action est irréversible.`)) return;
    state.appelsFonds = state.appelsFonds.filter((a) => Number(a.exercice) !== year);
    saveData();
    renderAll();
  });
  el.querySelectorAll('[data-action="add-appel-for-lot"]').forEach((btn) => {
    btn.addEventListener('click', () => openEntityModal('appel', null, { exercice: year, lotId: btn.dataset.lotId }));
  });
  el.querySelectorAll('.lot-card summary').forEach((summary) => {
    const card = summary.parentElement;
    // Au moment du clic, la carte n'a pas encore changé d'état.
    summary.addEventListener('click', () => lotsDeplies.set(card.dataset.key, !card.open));
  });
  el.querySelectorAll('[data-action="print-lot"]').forEach((btn) => {
    btn.addEventListener('click', () => printLotReport(btn.dataset.lotId, year));
  });
}

/* ---------- Budget ---------- */

function budgetTableHTML(postes, emptyLabel, locked) {
  if (postes.length === 0) return `<div class="empty-state">${emptyLabel}</div>`;
  const rows = postes
    .map((b) => {
      const prev = Number(b.previsionnel) || 0;
      const real = Number(b.realise) || 0;
      const pct = prev > 0 ? Math.min(150, (real / prev) * 100) : real > 0 ? 100 : 0;
      const over = real > prev;
      const ecart = prev - real;
      return `<tr${locked ? ' class="has-status"' : ''}>
        <td class="cell-main">${esc(b.poste)}</td>
        <td>${euro(prev)}</td>
        <td>${euro(real)}</td>
        <td class="${ecart < 0 ? 'neg' : ''}">${euro(ecart)}</td>
        <td class="cell-wide cell-bar"><div class="progress-track"><div class="progress-fill ${over ? 'over' : ''}" style="width:${pct}%"></div></div></td>
        ${locked ? '<td class="cell-status"><span class="badge badge-blue">Verrouillé</span></td>' : rowActionsHTML('budget', b.id)}
      </tr>`;
    });
  return tableHTML(['Poste', 'Prévisionnel', 'Réalisé', 'Écart', 'Progression', ''], rows);
}

function renderBudget() {
  const el = document.getElementById('tab-budget');
  const year = currentYear();
  const valide = isBudgetValide(year);
  const postes = state.budgetPostes
    .filter((b) => Number(b.exercice) === year)
    .sort((a, b) => (a.poste || '').localeCompare(b.poste || ''));

  const postesRecuperables = postes.filter((b) => b.recuperable !== 'Non');
  const postesNonRecuperables = postes.filter((b) => b.recuperable === 'Non');

  const totalPrev = postes.reduce((s, b) => s + (Number(b.previsionnel) || 0), 0);
  const totalReal = postes.reduce((s, b) => s + (Number(b.realise) || 0), 0);
  const totalRealRecuperable = postesRecuperables.reduce((s, b) => s + (Number(b.realise) || 0), 0);
  const totalRealNonRecuperable = postesNonRecuperables.reduce((s, b) => s + (Number(b.realise) || 0), 0);
  const ecartTotal = totalPrev - totalReal;

  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Budget / Réalisé</h1>
        <p class="page-subtitle">Total prévu ${euro(totalPrev)} — total réalisé ${euro(totalReal)} pour ${year} ${statutBadge(valide ? 'Validé' : 'Non validé')}</p>
      </div>
      <div class="header-actions">
        ${yearSelectHTML()}
        <button class="btn ${valide ? 'btn-ghost' : 'btn-primary'}" id="toggleValidationBtn">${valide ? 'Dévalider le budget' : 'Valider le budget'}</button>
        ${valide ? `<button class="btn btn-ghost" id="copyBudgetBtn">Créer le budget ${year + 1} (copier ${year})</button>` : ''}
        <button class="btn btn-primary" id="addBudgetBtn" ${valide ? 'disabled title="Dévalide le budget pour le modifier"' : ''}>Ajouter un poste</button>
      </div>
    </div>
    ${valide ? '' : `<p class="page-subtitle page-note">Une fois le budget réalisé de l'exercice validé, tu pourras créer le budget de l'année suivante à partir de celui-ci.</p>`}

    <div class="kpi-grid kpi-three">
      <div class="kpi-card">
        <div class="kpi-label">Réalisé récupérable</div>
        <div class="kpi-value">${euro(totalRealRecuperable)}</div>
        <div class="kpi-sub">${postesRecuperables.length} poste(s) récupérable(s)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Réalisé non récupérable</div>
        <div class="kpi-value">${euro(totalRealNonRecuperable)}</div>
        <div class="kpi-sub">${postesNonRecuperables.length} poste(s) non récupérable(s)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Écart total (prévu − réalisé)</div>
        <div class="kpi-value ${ecartTotal < 0 ? 'neg' : ''}">${euro(ecartTotal)}</div>
        <div class="kpi-sub">${ecartTotal < 0 ? 'Dépassement du budget voté' : 'Budget respecté ou excédentaire'}</div>
      </div>
    </div>

    <div class="card">
      <div class="card-title">Postes récupérables auprès des locataires</div>
      ${budgetTableHTML(postesRecuperables, `Aucun poste récupérable pour ${year}.`, valide)}
    </div>

    <div class="card">
      <div class="card-title">Postes non récupérables</div>
      ${budgetTableHTML(postesNonRecuperables, `Aucun poste non récupérable pour ${year}.`, valide)}
    </div>
  `;

  document.getElementById('toggleValidationBtn').addEventListener('click', () => {
    if (valide) {
      state.budgetValidations[year] = false;
    } else {
      if (!confirm(`Valider le budget ${year} ? Les postes seront verrouillés (tu pourras dévalider pour les modifier à nouveau).`)) return;
      state.budgetValidations[year] = true;
    }
    saveData();
    renderBudget();
  });

  if (!valide) {
    document.getElementById('addBudgetBtn').addEventListener('click', () => openEntityModal('budget'));
  }

  const copyBtn = document.getElementById('copyBudgetBtn');
  if (copyBtn) copyBtn.addEventListener('click', () => openBudgetCopyModal(year));
}

/* ---------- Travaux ---------- */

function renderTravaux() {
  const el = document.getElementById('tab-travaux');
  const travaux = state.travaux.slice().sort((a, b) => (b.dateVoteAG || '').localeCompare(a.dateVoteAG || ''));

  const rows = travaux.map(
    (t) => `<tr class="has-status two-cols">
        <td class="cell-main">${esc(t.titre)}${sub(t.description)}</td>
        <td>${euro(t.coutVote)}</td>
        <td>${t.coutReel !== '' && t.coutReel !== undefined ? euro(t.coutReel) : '—'}</td>
        <td>${fmtDate(t.dateVoteAG)}</td>
        <td>${esc(t.prestataire || '—')}</td>
        <td class="cell-status">${statutBadge(t.statut)}</td>
        ${rowActionsHTML('travaux', t.id)}
      </tr>`
  );

  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Travaux</h1>
        <p class="page-subtitle">${travaux.length} travaux enregistré(s)</p>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary" id="addTravauxBtn">Ajouter des travaux</button>
      </div>
    </div>
    <div class="card">
      ${
        travaux.length === 0
          ? `<div class="empty-state">Aucun travaux enregistré. Ajoute les travaux votés en AG pour suivre leur avancement et leur coût.</div>`
          : tableHTML(['Titre', 'Coût voté', 'Coût réel', 'Vote en AG', 'Prestataire', 'Statut', ''], rows)
      }
    </div>
  `;

  document.getElementById('addTravauxBtn').addEventListener('click', () => openEntityModal('travaux'));
}

/* ---------- Contacts ---------- */

function renderContacts() {
  const el = document.getElementById('tab-contacts');
  const contacts = state.contacts.slice().sort((a, b) => (a.type || '').localeCompare(b.type || ''));

  const rows = contacts.map(
    (c) => `<tr class="has-status wide-status">
        <td class="cell-main">${esc(c.nom)}${sub(c.notes)}</td>
        <td class="cell-wide">${c.telephone ? `<a class="link" href="tel:${esc(String(c.telephone).replace(/[^+\d]/g, ''))}">${esc(c.telephone)}</a>` : '—'}</td>
        <td class="cell-wide">${c.email ? `<a class="link" href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '—'}</td>
        <td class="cell-status">${statutBadge(c.type)}</td>
        ${rowActionsHTML('contact', c.id)}
      </tr>`
  );

  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Contacts</h1>
        <p class="page-subtitle">Syndic, conseil syndical, prestataires...</p>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary" id="addContactBtn">Ajouter un contact</button>
      </div>
    </div>
    <div class="card">
      ${
        contacts.length === 0
          ? `<div class="empty-state">Aucun contact enregistré. Ajoute le syndic, les membres du conseil syndical et tes prestataires habituels.</div>`
          : tableHTML(['Nom', 'Téléphone', 'Email', 'Type', ''], rows)
      }
    </div>
  `;

  document.getElementById('addContactBtn').addEventListener('click', () => openEntityModal('contact'));
}

/* ---------- Paramètres ---------- */

function renderLotsRows() {
  return state.lots.map(
    (l) => `<tr>
        <td class="cell-main">${esc(l.nom)}</td>
        <td>${esc(l.proprietaire || '—')}</td>
        <td>${esc(l.tantiemes || '—')}</td>
        ${rowActionsHTML('lot', l.id)}
      </tr>`
  );
}

function renderParametres() {
  const el = document.getElementById('tab-parametres');
  const im = state.immeuble;

  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Paramètres</h1>
        <p class="page-subtitle">Informations sur l'immeuble et gestion des données</p>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        Lots &amp; appartements
        <button class="btn btn-primary btn-sm" id="addLotBtn">Ajouter un lot</button>
      </div>
      ${
        state.lots.length === 0
          ? `<div class="empty-state">Aucun lot enregistré. Ajoute les appartements de l'immeuble pour pouvoir associer un appel de fonds à chacun.</div>`
          : tableHTML(['Lot', 'Propriétaire', 'Tantièmes', ''], renderLotsRows())
      }
    </div>

    <div class="card">
      <div class="card-title">Immeuble</div>
      <form id="immeubleForm" class="settings-grid">
        <div class="field">
          <label for="p_nom">Nom de la copropriété</label>
          <input class="input" id="p_nom" name="nom" value="${esc(im.nom || '')}" />
        </div>
        <div class="field">
          <label for="p_adresse">Adresse</label>
          <input class="input" id="p_adresse" name="adresse" value="${esc(im.adresse || '')}" />
        </div>
        <div class="field">
          <label for="p_nbLots">Nombre de lots dans l'immeuble</label>
          <input class="input" type="number" id="p_nbLots" name="nbLots" value="${esc(im.nbLots || '')}" />
        </div>
        <div class="field">
          <label for="p_totalTantiemes">Total des tantièmes de l'immeuble</label>
          <input class="input" type="number" id="p_totalTantiemes" name="totalTantiemes" value="${esc(im.totalTantiemes || '')}" />
        </div>
        <div class="field">
          <button class="btn btn-primary" type="submit">Enregistrer</button>
        </div>
      </form>
    </div>

    <div class="card">
      <div class="card-title">Sauvegarde des données</div>
      <p class="page-subtitle page-note">Toutes les données sont stockées uniquement dans ce navigateur (localStorage). Exporte régulièrement une sauvegarde JSON.</p>
      <div class="header-actions">
        <button class="btn btn-ghost" id="exportBtn">Exporter (JSON)</button>
        <button class="btn btn-ghost" id="importBtn">Importer un fichier JSON</button>
        <input type="file" id="importFile" accept="application/json" style="display:none" />
      </div>
    </div>
  `;

  document.getElementById('addLotBtn').addEventListener('click', () => openEntityModal('lot'));

  document.getElementById('immeubleForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    state.immeuble = {
      nom: fd.get('nom'),
      adresse: fd.get('adresse'),
      nbLots: fd.get('nbLots'),
      totalTantiemes: fd.get('totalTantiemes'),
    };
    saveData();
    renderAll();
  });

  document.getElementById('exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mycopro-export-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  const importFile = document.getElementById('importFile');
  document.getElementById('importBtn').addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!confirm('Importer ce fichier remplacera toutes les données actuelles. Continuer ?')) return;
        state = Object.assign(defaultData(), parsed, {
          immeuble: Object.assign(defaultData().immeuble, parsed.immeuble || {}),
        });
        saveData();
        renderAll();
      } catch (err) {
        alert("Fichier invalide : impossible de lire ce JSON.");
      }
    };
    reader.readAsText(file);
    importFile.value = '';
  });
}

/* ---------- Rendu global & délégation d'événements ---------- */

function renderAll() {
  // Un filtre peut viser un lot supprimé entre-temps : on revient alors à l'affichage par défaut.
  const lotExiste = (id) => state.lots.some((l) => l.id === id);
  if (state.selectedLotFilter && !lotExiste(state.selectedLotFilter)) state.selectedLotFilter = '';
  if (state.dashboardLotId && !lotExiste(state.dashboardLotId)) state.dashboardLotId = '';
  document.getElementById('immeubleNomSidebar').textContent = state.immeuble.nom || 'Ma copropriété';
  renderDashboard();
  renderCharges();
  renderBudget();
  renderTravaux();
  renderContacts();
  renderParametres();
}

document.querySelector('.content').addEventListener('click', (e) => {
  const actionBtn = e.target.closest('[data-action]');
  if (!actionBtn) return;
  const { action, type, id } = actionBtn.dataset;
  if (action === 'edit') openEntityModal(type, id);
  if (action === 'delete') deleteEntity(type, id);
  if (action === 'show-more') {
    actionBtn.parentElement.querySelectorAll('tr[hidden]').forEach((tr) => tr.removeAttribute('hidden'));
    actionBtn.remove();
  }
});

document.querySelector('.content').addEventListener('change', (e) => {
  if (e.target.id === 'yearSelect') {
    state.selectedYear = Number(e.target.value);
    saveData();
    renderAll();
  }
  if (e.target.id === 'lotFilterSelect') {
    state.selectedLotFilter = e.target.value;
    saveData();
    renderAll();
  }
  if (e.target.id === 'dashboardLotSelect') {
    state.dashboardLotId = e.target.value;
    saveData();
    renderDashboard();
  }
});

/* ---------- Relevé PDF par lot (impression navigateur) ---------- */

function printLotReport(lotId, year) {
  const lot = state.lots.find((l) => l.id === lotId);
  if (!lot) return;

  const appels = state.appelsFonds
    .filter((a) => Number(a.exercice) === year && a.lotId === lotId)
    .sort(comparePeriodes);
  const totalDu = appels.reduce((s, a) => s + (Number(a.montantDu) || 0), 0);
  const totalPaye = appels.reduce((s, a) => s + (Number(a.montantPaye) || 0), 0);
  const reste = totalDu - totalPaye;

  const totalTantiemesAll = totalTantiemesCount();
  const quotePart = totalTantiemesAll > 0 && lot.tantiemes ? (Number(lot.tantiemes) / totalTantiemesAll) * 100 : null;

  const budgets = state.budgetPostes.filter((b) => Number(b.exercice) === year);
  const totalRealiseGlobal = budgets.reduce((s, b) => s + (Number(b.realise) || 0), 0);
  const quotePartBudget = quotePart !== null ? (totalRealiseGlobal * quotePart) / 100 : null;

  const travauxConcernes = state.travaux.filter((t) => t.statut !== 'Terminé');

  const rowsAppels = appels
    .map(
      (a) => `<tr>
        <td>${esc(a.periode || '—')}</td>
        <td>${esc(a.libelle || '—')}</td>
        <td>${euro(a.montantDu)}</td>
        <td>${euro(a.montantPaye)}</td>
        <td>${fmtDate(a.dateEcheance)}</td>
        <td>${appelStatut(a)}</td>
      </tr>`
    )
    .join('');

  const rowsTravaux = travauxConcernes
    .map(
      (t) => `<tr>
        <td>${esc(t.titre)}</td>
        <td>${esc(t.statut)}</td>
        <td>${euro(t.coutVote)}</td>
        <td>${esc(t.prestataire || '—')}</td>
      </tr>`
    )
    .join('');

  document.getElementById('printArea').innerHTML = `
    <div class="print-doc">
      <h1>${esc(state.immeuble.nom || 'Copropriété')}</h1>
      <p>${esc(state.immeuble.adresse || '')}</p>
      <h2>Relevé de charges — ${esc(lot.nom)}</h2>
      <p>Exercice ${year} — édité le ${fmtDate(todayISO())}</p>

      <table>
        <tr><td>Propriétaire</td><td>${esc(lot.proprietaire || '—')}</td></tr>
        <tr><td>Tantièmes</td><td>${lot.tantiemes ? esc(lot.tantiemes) + (totalTantiemesAll ? ' / ' + totalTantiemesAll : '') : 'non renseignés'}</td></tr>
        <tr><td>Quote-part</td><td>${quotePart !== null ? quotePart.toFixed(2).replace('.', ',') + ' %' : 'non renseignée'}</td></tr>
      </table>

      <h3>Appels de fonds ${year}</h3>
      ${
        appels.length
          ? `<table><thead><tr><th>Période</th><th>Libellé</th><th>Montant dû</th><th>Montant payé</th><th>Échéance</th><th>Statut</th></tr></thead><tbody>${rowsAppels}</tbody></table>`
          : '<p>Aucun appel de fonds pour cet exercice.</p>'
      }
      <p class="print-total">Total dû : ${euro(totalDu)} — Total payé : ${euro(totalPaye)} — Reste à payer : ${euro(reste)}</p>

      <h3>Quote-part budget ${year} (estimation)</h3>
      <p>${quotePartBudget !== null ? `${euro(quotePartBudget)} sur ${euro(totalRealiseGlobal)} réalisé pour la copropriété` : 'Non calculable (tantièmes non renseignés)'}</p>

      <h3>Travaux en cours / votés</h3>
      ${
        travauxConcernes.length
          ? `<table><thead><tr><th>Titre</th><th>Statut</th><th>Coût voté</th><th>Prestataire</th></tr></thead><tbody>${rowsTravaux}</tbody></table>`
          : '<p>Aucun travaux en cours.</p>'
      }
    </div>
  `;

  window.print();
}

renderAll();
