// Integration tests: real users in the test database and real logins through /auth/login.
const request = require('supertest');
const { createUser } = require('../../src/services/userService');

const PASSWORD = 'integration-test-password';

// Creates a user with this role (unless it exists) and returns a supertest agent that is logged
// in as them and sends the CSRF header with every request.
async function loginAs(app, role, email = `${role}@test.example`) {
  const User = require('../../src/models/User');
  if (!(await User.findOne({ where: { email } }))) {
    await createUser({ email, name: role, role, password: PASSWORD });
  }
  const agent = request.agent(app).set('X-Requested-With', 'XMLHttpRequest');
  const res = await agent.post('/api/v1/auth/login').send({ email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`Login as ${role} failed: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

module.exports = { loginAs, PASSWORD };
