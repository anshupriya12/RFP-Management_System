// Unit tests only: a mocked User model with one active user per role, and request helpers that
// act as that user. Use with:
//   jest.mock('../../src/config/session', () => require('../support/fakeSession'));
//   jest.mock('../../src/models/User', () => require('../support/unitUsers').UserModelMock);
const USERS = {
  admin: { id: 1, email: 'admin@test.example', name: 'Admin', role: 'admin', active: true },
  buyer: { id: 2, email: 'buyer@test.example', name: 'Buyer', role: 'buyer', active: true },
  evaluator: { id: 3, email: 'eval@test.example', name: 'Evaluator', role: 'evaluator', active: true },
};

const UserModelMock = {
  ROLES: ['admin', 'buyer', 'evaluator'],
  findByPk: jest.fn(async (id) => Object.values(USERS).find((u) => u.id === Number(id)) || null),
};

// as('buyer').post(url) → a supertest request logged in as the buyer, with the CSRF header.
function as(role, request, app) {
  const agent = request(app);
  const wrap = (method) => (url) => {
    const req = agent[method](url).set('X-Requested-With', 'XMLHttpRequest');
    return role ? req.set('X-Test-User-Id', String(USERS[role].id)) : req;
  };
  return { get: wrap('get'), post: wrap('post'), patch: wrap('patch'), put: wrap('put') };
}

module.exports = { USERS, UserModelMock, as };
