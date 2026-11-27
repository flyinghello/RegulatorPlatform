import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptEntry, parseRoute, routeHash, sameRoute, parentRoute, routePath, pushEntry, moveTo } from './stack-model.ts';
const entry = (id, page = 'home') => ({ id, viewId: id, route: { page }, panels: {} });
test('deep links and unknown hashes', () => {
  assert.deepEqual(parseRoute('#admin/questions'), { page: 'admin', section: 'questions' });
  assert.deepEqual(parseRoute('#admin/key-settings'), { page: 'admin', section: 'key-settings' });
  assert.deepEqual(parseRoute('#unknown'), { page: 'home' });
  assert.equal(routeHash({ page: 'admin', section: 'questions' }), '#admin/questions');
  assert.equal(routeHash({ page: 'admin', section: 'key-settings' }), '#admin/key-settings');
});
test('replay reload keeps the chosen course and version', () => {
  const replay = { id: 'course/a', courseId: 'course/a', courseVersion: 3, kind: 'replay', time: '', title: '回放', instructor: '', detail: '' };
  const hash = routeHash({ page: 'player', replay });
  assert.equal(hash, '#player/course%2Fa/3');
  assert.equal(parseRoute(hash).replay.courseId, replay.courseId);
  assert.equal(parseRoute(hash).replay.courseVersion, 3);
  assert.deepEqual(parseRoute('#player/%invalid/3'), { page: 'home' });
});

test('live redirect links preserve a published event id in the system route', () => {
  const id = 'b4ee6806-9a75-447d-b11b-548e3b85f74f';
  assert.deepEqual(parseRoute(`#live/${id}`), { page: 'live', liveId: id });
  assert.equal(routeHash({ page: 'live', liveId: id }), `#live/${id}`);
  assert.deepEqual(parseRoute('#live/not-an-event'), { page: 'live' });
});
test('back and forward preserve route instances; branching drops forward entries', () => {
  const first = entry('a');
  let stack = pushEntry({ entries: [first], index: 0 }, entry('b', 'qa'));
  stack = moveTo(stack, 'a');
  assert.equal(stack.entries[stack.index], first);
  assert.equal(moveTo(stack, 'b').index, 1);
  stack = pushEntry(stack, entry('c', 'quest'));
  assert.deepEqual(stack.entries.map(value => value.id), ['a', 'c']);
});
test('page links form a tree rooted at home', () => {
  const hallId = '12345678-1234-1234-1234-123456789abc';
  assert.deepEqual(parentRoute({ page: 'live' }), { page: 'home' });
  assert.deepEqual(parentRoute({ page: 'player' }), { page: 'live' });
  assert.deepEqual(parentRoute({ page: 'explain', hallId }), { page: 'explain' });
  assert.deepEqual(parentRoute({ page: 'qa', bookId: hallId }), { page: 'qa' });
  assert.deepEqual(parentRoute({ page: 'admin', section: 'questions' }), { page: 'admin' });
  assert.equal(parentRoute({ page: 'home' }), null);
  assert.deepEqual(routePath({ page: 'player' }), [{ page: 'home' }, { page: 'live' }, { page: 'player' }]);
  assert.deepEqual(routePath({ page: 'explain', hallId }), [{ page: 'home' }, { page: 'explain' }, { page: 'explain', hallId }]);
});
test('book detail links coexist with restored replay links', () => {
  const bookId = '12345678-1234-1234-1234-123456789abc';
  assert.deepEqual(parseRoute(`#qa/book/${bookId}`), { page: 'qa', bookId });
  assert.equal(routeHash({ page: 'qa', bookId }), `#qa/book/${bookId}`);
  const replay = parseRoute('#player/course%2Fone/2');
  assert.equal(replay.replay.courseId, 'course/one');
  assert.equal(replay.replay.courseVersion, 2);
  assert.equal(routeHash(replay), '#player/course%2Fone/2');
});
test('each exhibition hall has a distinct shareable route that round trips', () => {
  const hallIds = ['12345678-1234-1234-1234-123456789abc', '87654321-abcd-abcd-abcd-cba987654321'];
  const hashes = hallIds.map(hallId => {
    const route = { page: 'explain', hallId };
    const hash = routeHash(route);
    assert.equal(hash, `#explain/hall/${hallId}`);
    assert.deepEqual(parseRoute(hash), route);
    return hash;
  });
  assert.notEqual(hashes[0], hashes[1]);
  assert.equal(sameRoute(parseRoute(hashes[0]), parseRoute(hashes[1])), false);
  assert.deepEqual(parseRoute('#explain'), { page: 'explain' });
  assert.equal(routeHash({ page: 'explain' }), '#explain');
});
test('floor routes round trip for every supported floor', () => {
  for (const floor of [1, 2, 3, 4]) {
    const route = { page: 'explain', floor };
    assert.equal(routeHash(route), `#explain/floor/${floor}`);
    assert.deepEqual(parseRoute(routeHash(route)), route);
  }
});
test('invalid hall and floor links fall back without selecting a target', () => {
  const hallId = '12345678-1234-1234-1234-123456789abc';
  for (const hash of [
    '#explain/hall', '#explain/hall/', '#explain/hall/not-a-uuid',
    `#explain/hall/${hallId}extra`, `#explain/hall/${hallId}/extra`,
    '#explain/hall/12345678-1234-1234-1234-123456789abg', '#explain/hall/%E0%A4%A',
    '#explain/floor', '#explain/floor/', '#explain/floor/0', '#explain/floor/5',
    '#explain/floor/-1', '#explain/floor/1.5', '#explain/floor/01', '#explain/floor/NaN',
    '#explain/floor/1/extra', '#explain/unknown/1',
  ]) assert.deepEqual(parseRoute(hash), { page: 'explain' }, hash);
  assert.equal(routeHash({ page: 'explain', hallId: 'invalid' }), '#explain');
  for (const floor of [0, 5, -1, 1.5, NaN]) {
    assert.equal(routeHash({ page: 'explain', floor }), '#explain');
  }
});
test('back and forward retain the selected exhibition hall and floor', () => {
  const first = { ...entry('hall-a', 'explain'), route: { page: 'explain', hallId: '12345678-1234-1234-1234-123456789abc' } };
  const second = { ...entry('hall-b', 'explain'), route: { page: 'explain', hallId: '87654321-abcd-abcd-abcd-cba987654321' } };
  const floor = { ...entry('floor-4', 'explain'), route: { page: 'explain', floor: 4 } };
  let stack = pushEntry(adoptEntry(first), second);
  stack = pushEntry(stack, floor);
  stack = moveTo(stack, first.id);
  assert.deepEqual(stack.entries[stack.index].route, first.route);
  stack = moveTo(stack, second.id);
  assert.deepEqual(stack.entries[stack.index].route, second.route);
  stack = moveTo(stack, floor.id);
  assert.deepEqual(stack.entries[stack.index].route, floor.route);
});
test('adopting an unowned browser entry resets the local cursor', () => {
  const adopted = entry('external', 'qa');
  const stack = adoptEntry(adopted);
  assert.deepEqual(stack, { entries: [adopted], index: 0 });
});
test('route equivalence uses the canonical page link', () => {
  assert.equal(sameRoute({ page: 'qa' }, { page: 'qa' }), true);
  assert.equal(sameRoute({ page: 'admin', section: 'questions' }, { page: 'admin', section: 'scores' }), false);
  const withTransientReplayData = { page: 'player', replay: { id: 'course', courseId: 'course', courseVersion: 1, kind: 'replay', time: '', title: '标题 A', instructor: '甲', detail: '' } };
  const refreshedReplayData = { ...withTransientReplayData, replay: { ...withTransientReplayData.replay, title: '标题 B', instructor: '乙' } };
  assert.equal(sameRoute(withTransientReplayData, refreshedReplayData), true);
});
