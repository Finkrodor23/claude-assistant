// Cockpit — Cooking
// Data: cooking/data/recipes.json

async function fetchJSON(p) {
  const r = await fetch(p);
  if (!r.ok) throw new Error(`${p} → ${r.status}`);
  return r.json();
}

function macroBar(protein, carbs, fat) {
  const total = (protein ?? 0) + (carbs ?? 0) + (fat ?? 0);
  if (!total) return '';
  const pP = Math.round((protein ?? 0) / total * 100);
  const pC = Math.round((carbs ?? 0) / total * 100);
  const pF = 100 - pP - pC;
  return `
    <div class="ck-macro-bar">
      <div class="ck-macro-seg ck-macro-p" style="width:${pP}%" title="Protein ${protein}g"></div>
      <div class="ck-macro-seg ck-macro-c" style="width:${pC}%" title="Carbs ${carbs}g"></div>
      <div class="ck-macro-seg ck-macro-f" style="width:${pF}%" title="Fat ${fat}g"></div>
    </div>
    <div class="ck-macro-legend">
      <span><span class="ck-macro-dot ck-macro-p"></span>P ${protein ?? 0}g</span>
      <span><span class="ck-macro-dot ck-macro-c"></span>C ${carbs ?? 0}g</span>
      <span><span class="ck-macro-dot ck-macro-f"></span>F ${fat ?? 0}g</span>
    </div>`;
}

function renderRecipe(recipe, idx) {
  const steps = recipe.steps ?? [];
  const ingredients = recipe.ingredients ?? [];
  return `
    <div class="card ck-recipe-card">
      <div class="ck-recipe-header">
        <div>
          <div class="ck-recipe-name">${recipe.link ? `<a href="${recipe.link}" target="_blank" rel="noopener" class="ck-recipe-link">${recipe.name}</a>` : recipe.name}</div>
          <div class="ck-recipe-meta">
            ${recipe.prepTime ? `<span>⏱ ${recipe.prepTime}</span>` : ''}
            ${recipe.servings ? `<span>· ${recipe.servings} serving${recipe.servings > 1 ? 's' : ''}</span>` : ''}
            ${recipe.difficulty ? `<span>· ${recipe.difficulty}</span>` : ''}
          </div>
        </div>
        <div class="ck-recipe-kcal">${recipe.calories ?? '—'}<span style="font-size:10px;font-weight:400"> kcal</span></div>
      </div>

      ${macroBar(recipe.protein, recipe.carbs, recipe.fat)}

      <div class="ck-recipe-body">
        <div class="ck-col">
          <div class="ck-col-title">Ingredients</div>
          <ul class="ck-ingredient-list">
            ${ingredients.map(i => `<li>${i}</li>`).join('')}
          </ul>
        </div>
        <div class="ck-col">
          <div class="ck-col-title">Method</div>
          <ol class="ck-step-list">
            ${steps.map(s => `<li>${s}</li>`).join('')}
          </ol>
        </div>
      </div>
      ${recipe.note ? `<div class="ck-note">${recipe.note}</div>` : ''}
    </div>`;
}

export async function render(container) {
  let data = null;
  try { data = await fetchJSON('./cooking/data/recipes.json'); } catch {}

  if (!data || data._empty || !Array.isArray(data.recipes) || !data.recipes.length) {
    container.innerHTML = `
      <div class="section-header">
        <div class="section-header-left">
          <div class="section-title">Recipe Rotation</div>
          <div class="section-subtitle">No recipes loaded</div>
        </div>
      </div>
      <div class="card">
        <div class="empty-state">
          <div class="empty-state-title">No recipes yet</div>
          <div class="empty-state-body">Run <code>/cockpit-cooking</code> to generate this week's recipes.</div>
        </div>
      </div>`;
    return;
  }

  const generated = data.generated
    ? new Date(data.generated).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : null;

  container.innerHTML = `
    <div class="section-header">
      <div class="section-header-left">
        <div class="section-title">Cooking</div>
        <div class="section-subtitle">${generated ? `Generated ${generated} · ` : ''}${data.recipes.length} recipe${data.recipes.length !== 1 ? 's' : ''}</div>
      </div>
    </div>
    ${data.recipes.map((r, i) => renderRecipe(r, i)).join('')}
  `;
}
