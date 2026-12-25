// The Apps tab's launch pad (0.8.0): which cards, in what order, with which shape, tagline and link.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchCards, shapeFor, taglineFor } from './launchpad.ts';

const app = (id: string, name: string, address: string | null) => ({ id, name, address, role: 'member', role_label: 'Member' });
const three = {
  apps: [
    { id: 'foundation', name: 'Foundation', address: null, role: null, role_label: null },
    app('palimpath', 'Palimpath', 'https://palimpath.tekkster.works'),
    app('vehiclecomparo', 'VehicleComparo', null),
  ],
};

test('shapeFor: one shape per known app, a diamond for any other', () => {
  assert.equal(shapeFor('vehiclecomparo'), 'triangle');
  assert.equal(shapeFor('palimpath'), 'circle');
  assert.equal(shapeFor('foundation'), 'square');
  assert.equal(shapeFor('someotherapp'), 'diamond');
});

test('taglineFor: the four taglines, verbatim, and none for any other app', () => {
  assert.equal(taglineFor('vehiclecomparo'), 'Your perfect vehicle may not be what you think');
  assert.equal(taglineFor('palimpath'), 'Human history in the fourth dimension');
  assert.equal(taglineFor('palingaea'), 'The autobiography of Earth');
  assert.equal(taglineFor('foundation'), 'Manage people and roles for every app');
  assert.equal(taglineFor('someotherapp'), null);
});

test('launchCards: a manager gets the Ostiarch card first, then each other app in order', () => {
  assert.deepEqual(launchCards(three, true), [
    { id: 'foundation', name: 'Ostiarch', shape: 'square', tagline: 'Manage people and roles for every app', href: '/people' },
    { id: 'palimpath', name: 'Palimpath', shape: 'circle', tagline: 'Human history in the fourth dimension', href: 'https://palimpath.tekkster.works/' },
    { id: 'vehiclecomparo', name: 'VehicleComparo', shape: 'triangle', tagline: 'Your perfect vehicle may not be what you think', href: null },
  ]);
});

test('launchCards: someone who manages nothing gets no Ostiarch card, and the foundation row never makes one', () => {
  const cards = launchCards(three, false);
  assert.deepEqual(cards.map((c) => c.id), ['palimpath', 'vehiclecomparo']);
  assert.equal(cards[0].href, 'https://palimpath.tekkster.works/');
  assert.equal(cards[1].href, null);
});

test('launchCards: a hostile or odd address is never a link', () => {
  for (const address of ['javascript:alert(1)', 'http://evil.example', 'https://evil.example@good.example', '']) {
    const [card] = launchCards({ apps: [app('someotherapp', 'Some other app', address)] }, false);
    assert.equal(card.href, null, address);
    assert.equal(card.shape, 'diamond');
    assert.equal(card.tagline, null);
  }
});

test('launchCards: a person with no apps at all gets no cards', () => {
  assert.deepEqual(launchCards({ apps: [] }, false), []);
});
