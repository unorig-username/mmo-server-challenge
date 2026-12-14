// Title screen (spec 5.4, 7.4) and small DOM helpers. Colours and names are the palette of record.
export const TEAMS = [
  { name: 'Team Candy Cane', color: '#D55E00', blurb: 'Sweet, sharp, striped.' },
  { name: 'The Evergreens', color: '#009E73', blurb: 'Never lose their colour.' },
  { name: 'Team Yellow Snow', color: '#D99A00', blurb: 'You were warned.' },
  { name: 'The Frostbites', color: '#2F5BD3', blurb: 'They bite back.' },
];

// The in-game looks (render.js person) in a neutral colour: Elf hat, Queen crown, shaggy Yeti with a scarf (and eyes, so it reads small).
const BODY = '<circle cx="20" cy="28" r="10" fill="#5b7486" stroke="#fff" stroke-width="1.5"/>';
const ICONS = {
  Elf: `${BODY}<path d="M12 21.5H28L24.5 6.5Z" fill="#5b7486" stroke="#fff" stroke-width="1.5"/>`,
  Queen: `${BODY}<path d="M12 20.5V10.5L16 16L20 9L24 16L28 10.5V20.5Z" fill="#ffd23f" stroke="#6b4a00" stroke-width="1.5"/>`,
  Yeti: '<path d="M34 21L30.5 24.8L30.7 30L25.6 30.7L22.4 34.8L18.1 32L13 33.1L11.4 28.2L6.8 25.8L8.8 21L6.8 16.2L11.4 13.8L13 8.9L18.1 10L22.4 7.2L25.6 11.3L30.7 12L30.5 17.2Z" '
    + 'fill="#f3f7fa" stroke="#6b8394" stroke-width="1.5"/><path d="M9.5 16.8H30.5V21.3H27.7V28H23.5V21.3H9.5Z" fill="#5b7486"/>'
    + '<circle cx="16.5" cy="13" r="1.6" fill="#12202b"/><circle cx="23.5" cy="13" r="1.6" fill="#12202b"/>',
};
const role = (name) => `<span><svg viewBox="4 5 32 33" aria-hidden="true">${ICONS[name]}</svg><b>${name}</b></span>`;

// Resolves with {name, team} (team is null when the player picks nothing: the server assigns one).
// mem: {name, team, shelf} remembered in this browser (stamps.js): the name and team to start from, the shelf's HTML.
export function titleScreen(root, mem = {}) {
  return new Promise((resolve) => {
    let team = mem.team ?? null;
    root.innerHTML = `<div class="card">
      <h1>Snow Man's Land</h1>
      <p class="tag">No man's land? Snow man's land.</p>
      <p class="keys"><span class="pill"><kbd>WASD</kbd> <kbd>&uarr;&larr;&darr;&rarr;</kbd> move</span>
      <span class="pill"><kbd>Click</kbd> <kbd>Space</kbd> throw</span> <span class="pill"><kbd>C</kbd> crown</span></p>
      <p class="how small">The mouse aims. <b>M</b>: sound. <b>1-4</b>: ping everyone near you: Queen here! · Yeti incoming! · Got a present! · Help!</p>
      <div class="strip" role="img" aria-label="Queen freezes Elf, Elf wraps Yeti, Yeti topples Queen">${role('Queen')}<i>freezes</i>${role('Elf')}<i>wraps</i>${role('Yeti')}<i>topples</i>${role('Queen')}</div>
      <p class="how">Everyone starts as an Elf. A present buys a Yeti suit at the Yeti Pass.</p>
      <p class="how"><b>Four ways to win a round</b></p>
      <ul><li><b>Snowdown:</b> your Yetis topple enemy Queens 3 times.</li>
      <li><b>Stuffed Stocking:</b> carry presents from Santa's ring to your Queen.</li>
      <li><b>Sleigh Ride:</b> most paint in Santa's ring when he lifts off, 3 times in a row.</li>
      <li><b>Snow Day:</b> most snow painted when time runs out.</li></ul>
      <input id="nm" type="text" maxlength="16" placeholder="Your name" autocomplete="off">
      <div class="teams"></div>
      <button class="play">Play</button>${mem.shelf ?? ''}
      <p class="tip">Never eat the yellow snow.</p></div>`;
    const grid = root.querySelector('.teams');
    const btns = TEAMS.map((t, i) => {
      const b = document.createElement('button');
      b.className = 'team';
      b.setAttribute('aria-pressed', String(i === team));
      const sw = document.createElement('span');
      sw.className = 'sw';
      sw.style.background = t.color;
      const nm = document.createElement('b');
      nm.append(sw, t.name);
      const sm = document.createElement('small');
      sm.textContent = t.blurb;
      b.append(nm, sm);
      b.onclick = () => {
        team = team === i ? null : i; // click again to leave it to the server
        btns.forEach((x, j) => x.setAttribute('aria-pressed', String(j === team)));
      };
      grid.append(b);
      return b;
    });
    // Blur first: a focused input that is hidden keeps the keys in Firefox, and typing() in main.js then drops them all.
    const go = () => { document.activeElement?.blur(); root.hidden = true; resolve({ name: root.querySelector('#nm').value.trim(), team }); };
    root.querySelector('.play').onclick = go;
    root.querySelector('#nm').onkeydown = (e) => { if (e.key === 'Enter') go(); };
    root.querySelector('#nm').value = mem.name ?? '';
    root.querySelector('#nm').focus();
  });
}

let toastTimer = 0;
export function toast(text, ms = 3500) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}
