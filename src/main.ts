import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/geist-mono/index.css';
import './ui/ui.css';
import { openLink } from './host/client.ts';
import { createWorldView } from './render/WorldView.ts';
import { App } from './ui/App.ts';

const world = document.getElementById('world')!, ui = document.getElementById('ui')!;
try {
  new App(ui, world, openLink(), createWorldView(world, { communityNameOf: (c) => `Community ${c.id}, ${c.size}` }));
} catch (e) {
  console.error(e);
  const p = document.createElement('p');
  p.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;padding:24px;text-align:center';
  p.textContent = `The world could not be shown: ${e instanceof Error ? e.message : String(e)}`;
  ui.replaceChildren(p);
}
