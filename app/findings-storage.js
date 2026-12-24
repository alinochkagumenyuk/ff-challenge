const FINDINGS_STORE = 'findings';
let databasePromise;

function openFindingsDatabase() {
  databasePromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('ff_challenge_findings', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(FINDINGS_STORE, {keyPath: 'id'});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    databasePromise = null;
    throw error;
  });
  return databasePromise;
}

async function readStoredFindings() {
  const database = await openFindingsDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(FINDINGS_STORE, 'readonly');
    const request = transaction.objectStore(FINDINGS_STORE).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readStoredFinding(id) {
  const database = await openFindingsDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(FINDINGS_STORE, 'readonly');
    const request = transaction.objectStore(FINDINGS_STORE).get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function storeFinding(finding, replace = false) {
  const database = await openFindingsDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(FINDINGS_STORE, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('Запись прервана'));
    const store = transaction.objectStore(FINDINGS_STORE);
    if (replace) store.put(finding);
    else store.add(finding);
  });
}
