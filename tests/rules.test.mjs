// Checks firestore.rules against a local Firestore. Run with: npm test
import { after, before, beforeEach, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { serverTimestamp, arrayRemove, arrayUnion, collection, deleteDoc, doc, getDoc, getDocs, setDoc, setLogLevel, updateDoc, writeBatch } from 'firebase/firestore';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const MEMBERS = ['admin', 'bob', 'cat'];
const wish = (ownerUid, count = 1) => ({ name: 'Wish', price: '', count, priority: 'low', link: '', notes: '', ownerUid });
const member = name => ({ name, photoURL: null, joinedAt: null });
let env;
const as = uid => env.authenticatedContext(uid).firestore();

before(async () => {
  setLogLevel('silent');
  env = await initializeTestEnvironment({
    projectId: 'demo-wishlist',
    firestore: { rules: read('firestore.rules'), host: '127.0.0.1', port: 8080 }
  });
});
after(() => env.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await seed(async db => {
    await setDoc(doc(db, 'admins/admin'), { role: 'admin' });
    await setDoc(doc(db, 'groups/g'), { name: 'G', createdBy: 'admin', memberUids: MEMBERS });
    await setDoc(doc(db, 'invites/OLD'), { groupId: 'g', groupName: 'G' });
    for (const uid of MEMBERS) await setDoc(doc(db, 'groups/g/members', uid), member(uid));
    await setDoc(doc(db, 'groups/g/wishes/w'), wish('bob', 5));
  });
});
const seed = fn => env.withSecurityRulesDisabled(c => fn(c.firestore()));

function join(uid, code, { memberUids = arrayUnion(uid), ...extra } = {}) {
  const db = as(uid);
  const batch = writeBatch(db);
  batch.set(doc(db, 'groups/g/members', uid), { ...member(uid), ...extra });
  batch.set(doc(db, 'users', uid), { groupId: 'g', inviteCode: code });
  batch.update(doc(db, 'groups/g'), { memberUids });
  return batch.commit();
}

test('joining needs a valid invite code', async () => {
  await assertFails(join('dan', 'WRONG'));
  await assertSucceeds(join('dan', 'OLD'));
});

test('joining cannot show the code to others, pad the member list, or carry a broken date', async () => {
  await assertFails(join('dan', 'OLD', { inviteCode: 'OLD' }));
  await assertFails(join('dan', 'OLD', { memberUids: [...MEMBERS, 'dan', 'dan'] }));
  await assertFails(join('dan', 'OLD', { joinedAt: { toMillis: 1 } }));
  await assertSucceeds(join('dan', 'OLD'));
  await assertFails(getDoc(doc(as('bob'), 'users/dan')));
});

test('dates must be dates', async () => {
  const add = createdAt => setDoc(doc(as('bob'), 'groups/g/wishes/d1'), { ...wish('bob'), createdAt });
  await assertFails(add({ toMillis: 1 }));
  await assertFails(add('x'.repeat(10000)));
  await assertSucceeds(add(serverTimestamp()));
  await assertFails(setDoc(doc(as('cat'), 'groups/g/wishes/w/claims/cat'), { qty: 1, claimedAt: 'x' }));
  await assertSucceeds(setDoc(doc(as('cat'), 'groups/g/wishes/w/claims/cat'), { qty: 1, claimedAt: serverTimestamp() }));
});

test('someone removed cannot rejoin once the code is replaced with them', async () => {
  const db = as('admin');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'groups/g/members/cat'));
  batch.update(doc(db, 'groups/g'), { memberUids: arrayRemove('cat') });
  batch.delete(doc(db, 'invites/OLD'));
  batch.set(doc(db, 'invites/NEW'), { groupId: 'g', groupName: 'G', createdAt: null });
  await assertSucceeds(batch.commit());
  await assertFails(join('cat', 'OLD'));
});

test('a member doc cannot be added or removed on its own', async () => {
  await assertFails(setDoc(doc(as('dan'), 'groups/g/members/dan'), member('dan')));
  await assertFails(deleteDoc(doc(as('cat'), 'groups/g/members/cat')));
});

test('leaving removes the member doc and the membership together', async () => {
  const db = as('cat');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'groups/g/members/cat'));
  batch.update(doc(db, 'groups/g'), { memberUids: arrayRemove('cat') });
  await assertSucceeds(batch.commit());
});

test('an admin can create a Group', async () => {
  const db = as('admin');
  const batch = writeBatch(db);
  batch.set(doc(db, 'groups/new'), { name: 'New', createdBy: 'admin', createdAt: null, memberUids: ['admin'] });
  batch.set(doc(db, 'invites/NEWCODE'), { groupId: 'new', groupName: 'New', createdAt: null });
  batch.set(doc(db, 'groups/new/members/admin'), member('admin'));
  await assertSucceeds(batch.commit());
});

test('members add wishes only as themselves, with plain ids', async () => {
  const add = (uid, id, owner) => setDoc(doc(as(uid), 'groups', 'g', 'wishes', id), wish(owner));
  await assertSucceeds(add('bob', 'Abc123', 'bob'));
  await assertFails(add('bob', 'Abc124', 'cat'));
  await assertFails(add('dan', 'Abc125', 'dan'));
  await assertFails(add('bob', 'x"><img src=q onerror=alert(1)>', 'bob'));
});

test('a member can delete a full batch of their own wishes, as leaving does', async () => {
  const limit = Number(read('index.html').match(/MEMBER_BATCH_LIMIT = (\d+)/)[1]);
  await seed(async db => {
    for (let i = 0; i < limit; i++) await setDoc(doc(db, 'groups/g/wishes/n' + i), wish('bob'));
  });
  const db = as('bob');
  const batch = writeBatch(db);
  for (let i = 0; i < limit; i++) batch.delete(doc(db, 'groups/g/wishes/n' + i + '/claims/cat'));
  await assertSucceeds(batch.commit());
});

test('claims: not on your own wish, not over the count', async () => {
  const claim = (uid, qty) => setDoc(doc(as(uid), 'groups/g/wishes/w/claims', uid), { qty, claimedAt: null });
  await assertFails(claim('bob', 1));
  await assertFails(claim('cat', 6));
  await assertSucceeds(claim('cat', 3));
});

test('a claim can be marked Bought after the count is lowered, but not raised', async () => {
  const mine = doc(as('cat'), 'groups/g/wishes/w/claims/cat');
  await setDoc(mine, { qty: 3, claimedAt: null });
  await updateDoc(doc(as('bob'), 'groups/g/wishes/w'), { count: 2 });
  await assertSucceeds(updateDoc(mine, { bought: true }));
  await assertFails(updateDoc(mine, { qty: 4 }));
});

const item = { name: 'Socks', price: '9.99', count: 2, priority: 'low', link: '', notes: '', image: '', bought: false, createdAt: null };

const open = (uid, groupId = 'g') => setDoc(doc(as(uid), 'users', uid), { groupId });

test('a To buy list works for its owner, once in a Group', async () => {
  const mine = doc(as('bob'), 'users/bob/items/i1');
  await assertFails(setDoc(mine, item));
  await assertSucceeds(open('bob'));
  await assertSucceeds(setDoc(mine, item));
  await assertFails(updateDoc(mine, { createdAt: 'x' }));
  await assertSucceeds(updateDoc(mine, { bought: true }));
  await assertSucceeds(getDocs(collection(as('bob'), 'users/bob/items')));
  await assertSucceeds(deleteDoc(mine));
});

test('someone in no Group cannot store anything', async () => {
  await assertFails(open('loner'));
  await assertFails(open('loner', 'nowhere'));
  await assertFails(setDoc(doc(as('loner'), 'users/loner/items/i1'), item));
  await seed(db => setDoc(doc(db, 'users/loner'), { groupId: 'g' }));   // as if removed since
  await assertFails(setDoc(doc(as('loner'), 'users/loner/items/i1'), item));
});

test('nobody else can see or change a To buy list, admins included', async () => {
  await seed(db => setDoc(doc(db, 'users/bob/items/i1'), item));
  for (const db of [as('cat'), as('admin'), env.unauthenticatedContext().firestore()]) {
    const theirs = doc(db, 'users/bob/items/i1');
    await assertFails(getDoc(theirs));
    await assertFails(getDocs(collection(db, 'users/bob/items')));
    await assertFails(updateDoc(theirs, { bought: true }));
    await assertFails(deleteDoc(theirs));
    await assertFails(setDoc(doc(db, 'users/bob/items/i2'), item));
  }
});

test('To buy items are checked like wishes', async () => {
  await open('bob');
  const add = (id, change) => setDoc(doc(as('bob'), 'users/bob/items', id), { ...item, ...change });
  await assertFails(add('i1', { name: '' }));
  await assertFails(add('i1', { link: 'javascript:alert(1)' }));
  await assertFails(add('i1', { image: 'data:text/html,x' }));
  await assertFails(add('i1', { bought: 'yes' }));
  await assertFails(add('i1', { extra: 1 }));
  await assertFails(add("i');x('", {}));
});

// The two batches the app's "Move" button sends, at its full batch size.
test('wishes move to a To buy list and back in one batch', async () => {
  const limit = Number(read('index.html').match(/MEMBER_BATCH_LIMIT = (\d+)/)[1]);
  const { bought, ...shared } = item;
  const ids = Array.from({ length: limit }, (_, i) => 'm' + i);
  const wishDoc = (db, id) => doc(db, 'groups/g/wishes', id);
  const itemDoc = (db, id) => doc(db, 'users/bob/items', id);
  await seed(async db => { for (const id of ids) await setDoc(wishDoc(db, id), wish('bob')); });

  await open('bob');
  const db = as('bob');
  const out = writeBatch(db);
  ids.forEach((id, i) => {
    out.set(itemDoc(db, id), item);
    if (i % 2) out.update(wishDoc(db, id), { moved: true }); else out.delete(wishDoc(db, id));
  });
  await assertSucceeds(out.commit());

  const back = writeBatch(db);
  ids.forEach((id, i) => {
    if (i % 2) back.update(wishDoc(db, id), { moved: false }); else back.set(wishDoc(db, id), { ...shared, ownerUid: 'bob' });
    back.delete(itemDoc(db, id));
  });
  await assertSucceeds(back.commit());
});

test('only the owner can mark a wish as moved', async () => {
  await assertFails(updateDoc(doc(as('cat'), 'groups/g/wishes/w'), { moved: true }));
  await assertFails(updateDoc(doc(as('bob'), 'groups/g/wishes/w'), { moved: 'yes' }));
  await assertSucceeds(updateDoc(doc(as('bob'), 'groups/g/wishes/w'), { moved: true }));
});
