const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

function fixture(employeeId, storedIds, role = 'employee') {
  const user = { id: 'account-1', employeeId, role };
  const filename = path.resolve(__dirname, '../app/lib/apiAuth.ts');
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = module.paths;
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name === '@/auth') return { auth: async () => ({ user }) };
    if (name === '@/app/lib/rbac') return { hasPermission: (r, p) => r === 'employee' && p.startsWith('attendance:') };
    if (name === '@/app/lib/db') return {
      getCollection: async () => ({
        find: filter => ({
          limit: max => ({
            toArray: async () => storedIds
              .filter(id => new RegExp(filter.employeeId.$regex, filter.employeeId.$options).test(id))
              .slice(0, max).map(id => ({ employeeId: id })),
          }),
        }),
      }),
    };
    return original(name);
  };
  mod._compile(source, filename);
  return { api: mod.exports, user };
}

test('old uppercase sessions resolve to the enrollment ID for attendance', async () => {
  const { api, user } = fixture('SS-1094', ['ss-1094']);
  const result = await api.requirePermission('attendance:write:self');
  assert.equal(result.ok, true);
  assert.equal(result.user.employeeId, 'ss-1094');
  assert.equal(user.employeeId, 'SS-1094');
});

test('surrounding whitespace is resolved without changing employee ID contents', async () => {
  const { api } = fixture(' SS-42 ', [' ss-42 ']);
  assert.equal((await api.getSessionUser()).employeeId, ' ss-42 ');
});

test('ambiguous enrollment IDs cannot select an employee', async () => {
  const { api } = fixture('SS-42', ['ss-42', 'SS-42']);
  assert.equal((await api.getSessionUser()).employeeId, null);
});

test('regex characters remain literal and never match a different employee', async () => {
  const { api } = fixture('SS-.*', ['ss-42']);
  assert.equal((await api.getSessionUser()).employeeId, 'SS-.*');
});

test('normalization does not give an employee payroll management permission', async () => {
  const { api } = fixture('SS-42', ['ss-42']);
  assert.equal((await api.requirePermission('payroll:manage')).ok, false);
});

test('blank and unlinked sessions do not select an employee', async () => {
  assert.equal((await fixture('  ', ['ss-42']).api.getSessionUser()).employeeId, null);
  assert.equal((await fixture(null, ['ss-42']).api.getSessionUser()).employeeId, null);
});
