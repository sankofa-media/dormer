import {describe, it, expect} from 'vitest';
import {readFileSync, readdirSync, existsSync} from 'node:fs';
import {parse} from 'yaml';
import {validateProject, references} from '../src/model';
import {projectPage, markdown} from '../src/render';
import {fixtureData} from './fixtures';

const bi = {ru: 'Текст', en: 'Text'};
const tracks = {alina: {title: 'Für Alina', artist: 'Alexander Malter', year: '1999', video_id: 'Zj0sd4i_2AE'}, fratres: {title: 'Fratres', artist: 'Gidon Kremer, Keith Jarrett', year: '1984', video_id: 'gmgM_HgZmNc'}};
const glossary = {bell: {ru: 'Колокол *звучит*', en: 'A bell *rings*', image: 'bell.jpg', credit: 'Photo: Archive', track: 'alina'}};
const sources = {hillier: {ru: 'Хиллиер, 1997', en: 'Hillier, 1997', url: 'https://example.com/hillier'}, brauneiss: {ru: 'Брауэйс', en: 'Brauneiss'}};
const text = (ru: string) => ({type: 'text', text: {ru, en: ru}});
function project(blocks: unknown[], extra: object = {}) {
 return {id: 'demo', layout: 'longread', theme: 'hall', title: bi, dek: bi, date: '2026-12-01', tracks, glossary, sources, chapters: [{id: 'one', name: bi, blocks}], ...extra};
}
const figures = {'demo/bell.jpg': {width: 300, height: 200}, 'demo/a.jpg': {width: 1200, height: 800}, 'demo/b.jpg': {width: 900, height: 1200}};
const render = (p: ReturnType<typeof project>, lang: 'ru' | 'en' = 'ru') => projectPage({...fixtureData(p as never), figures}, validateProject(p), lang);

describe('references from the text into the project maps', () => {
 it('every project YAML refers only to tracks, glossary entries, sources and images that exist', () => {
  for (const id of readdirSync('content/projects')) {
   const file = `content/projects/${id}/project.yaml`;
   if (!existsSync(file)) continue;
   const p = parse(readFileSync(file, 'utf8'));
   expect(() => validateProject(p), id).not.toThrow();
   for (const img of references(p).img) expect(existsSync(`public/projects/${id}/photos/${img}`), `${id}/${img}`).toBe(true);
  }
 });
 it('fails on unknown play:, gloss:, cite:, [[tracks:]] and {track:} references', () => {
  expect(() => validateProject(project([text('a [x](play:alina) [y](gloss:bell) [z](cite:hillier)'), {type: 'playlist', title: bi, items: [{track: 'fratres'}]}]))).not.toThrow();
  expect(() => validateProject(project([text('[x](play:nope)')]))).toThrow('Unknown track: nope');
  expect(() => validateProject(project([text('[x](gloss:nope)')]))).toThrow('Unknown glossary entry: nope');
  expect(() => validateProject(project([text('[x](cite:nope)')]))).toThrow('Unknown source: nope');
  expect(() => validateProject(project([text('[[tracks: alina, nope]]')]))).toThrow('Unknown track: nope');
  expect(() => validateProject(project([{type: 'playlist', title: bi, items: [{track: 'nope'}]}]))).toThrow('Unknown track: nope');
  expect(() => validateProject(project([text('ok')], {glossary: {g: {...glossary.bell, track: 'nope'}}}))).toThrow('Unknown track');
  expect(() => validateProject(project([text('![c](img:../secret.jpg|x)')]))).toThrow('image path');
  expect(() => validateProject(project([text('ok')], {sources: {s: {ru: 'a', en: 'b', url: 'javascript:alert(1)'}}}))).toThrow('source URL');
 });
});

describe('rendering references', () => {
 it('a play: link renders the label and a ▶ button that the dock plays', () => {
  const html = render(project([text('Слушайте [«Für Alina»](play:alina) сейчас.')]));
  expect(html).toContain('<span class="play-ref">«Für Alina»&nbsp;<button type="button" class="play-inline" data-dock="Zj0sd4i_2AE" data-title="Für Alina" data-year="1999" data-artist="Alexander Malter" aria-pressed="false" aria-label="Слушать: Für Alina">▶\uFE0E</button></span>');
 });
 it('a gloss: link renders a dotted term and its card with image, credit, definition and play button', () => {
  const html = render(project([text('Это [колокол](gloss:bell).')]));
  expect(html).toContain('<button type="button" class="gloss-ref" data-pop="gloss-bell" aria-expanded="false">колокол</button>');
  const store = html.slice(html.indexOf('class="pop-store"'));
  expect(store).toContain('data-pop-id="gloss-bell"');
  expect(store).toContain('src="/projects/demo/photos/bell.jpg" alt="" width="300" height="200"');
  expect(store).toContain('<figcaption>Photo: Archive</figcaption>');
  expect(store).toContain('Колокол <em>звучит</em>');
  expect(store).toContain('class="play-inline" data-dock="Zj0sd4i_2AE"');
  expect(render(project([text('Это [bell](gloss:bell).')]), 'en')).toContain('A bell <em>rings</em>');
 });

 it('a glossary card shows credit_en on the English page and credit on the Russian one', () => {
  const p = project([text('Это [колокол](gloss:bell).')], {glossary: {bell: {...glossary.bell, credit: 'Фото: Архив', credit_en: 'Photo: Archive'}}});
  expect(render(p)).toContain('<figcaption>Фото: Архив</figcaption>');
  expect(render(p, 'en')).toContain('<figcaption>Photo: Archive</figcaption>');
  expect(() => validateProject(project([], {glossary: {bell: {...glossary.bell, credit_en: 5}}}))).toThrow();
 });
 it('numbers citations by first appearance and links the source when it has a URL', () => {
  const html = render(project([text('Один[.](cite:brauneiss) Два[.](cite:hillier)'), text('Три[.](cite:brauneiss)')]));
  const nums = [...html.matchAll(/data-pop="cite-(\w+)"[^>]*>(\d)</g)].map(m => `${m[1]}${m[2]}`);
  expect(nums).toEqual(['brauneiss1', 'hillier2', 'brauneiss1']);
  expect(html).toContain('<a href="https://example.com/hillier" target="_blank" rel="noopener">Источник ↗</a>');
  expect(html.match(/data-pop-id="cite-/g)).toHaveLength(2);
 });
 it('only paragraphs and list items carry references; subheads keep the plain label', () => {
  const html = render(project([text('### Про [колокол](gloss:bell)\n\n- пункт [здесь](play:fratres)\n- второй')]));
  expect(html).toContain('<h3 class="text-subhead">Про колокол</h3>');
  expect(html).toContain('<ul><li>пункт <span class="play-ref">здесь');
  expect(markdown('[x](gloss:bell) [y](play:alina)')).toBe('<p>x y</p>');
 });
 it('a [[tracks:]] line is an inline playlist with the work first and the performer below', () => {
  const html = render(project([text('Две версии:\n[[tracks: alina, fratres]]\nдальше.')]));
  expect(html).toContain('<p>Две версии:</p><section class="playlist playlist-inline" aria-label="Für Alina, Fratres"><ol class="playlist-tracks">');
  expect(html).toContain('<span class="track-label"><span class="track-work">«Für Alina»</span><span class="track-by">Alexander Malter, <time>1999</time></span></span>');
  expect(html).toContain('</section><p>дальше.</p>');
  expect(render(project([{type: 'playlist', title: bi, items: [{track: 'fratres'}]}]), 'en')).toContain('<span class="track-work">Fratres</span><span class="track-by">Gidon Kremer, Keith Jarrett, <time>1984</time>');
 });
 it('image lines become figures with size attributes, side by side when adjacent', () => {
  const html = render(project([text('Текст.\n\n![Пярт в *1976*](img:a.jpg|Фото: Архив)\n![Нора](img:b.jpg|Фото: Б)\n\n![Одна](img:a.jpg)')]));
  expect(html).toContain('<div class="figure-row"><figure class="text-figure"><img src="/projects/demo/photos/a.jpg" alt="Пярт в 1976" width="1200" height="800" loading="lazy" decoding="async"><figcaption><span class="fig-caption">Пярт в <em>1976</em></span><span class="fig-credit">Фото: Архив</span></figcaption></figure><figure class="text-figure"><img src="/projects/demo/photos/b.jpg"');
  expect(html.match(/class="figure-row"/g)).toHaveLength(1);
  expect(html.match(/class="text-figure"/g)).toHaveLength(3);
  expect(html).toContain('</div><figure class="text-figure"><img src="/projects/demo/photos/a.jpg" alt="Одна"');
  expect(() => render(project([text('![x](img:missing.jpg)')]))).toThrow('Unknown image');
 });
});
