// Creates a user (the first admin, or anyone else) from the command line:
//   npm run user:create -- --email admin@company.example --name "Asha Admin" --role admin
// The password is typed at a hidden prompt, or piped in on stdin (for scripts and Docker):
//   echo "a long password here" | npm run user:create -- --email ... --name ... --role ...
// It is never taken from a command-line argument or an environment variable, so it doesn't
// end up in shell history, .env files or Docker settings.
require('dotenv').config();
const readline = require('node:readline');
const { parseArgs } = require('node:util');
const { sequelize } = require('../src/config/db');
const { createUser } = require('../src/services/userService');
const { createUserBody } = require('../src/validators/auth');

function readHidden(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (text) => rl.output.write(text.includes(prompt) ? prompt : ''); // echo nothing
    rl.question(prompt, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function readPassword() {
  if (process.stdin.isTTY) {
    const first = await readHidden('Password (min. 12 characters): ');
    const second = await readHidden('Repeat password: ');
    if (first !== second) throw new Error('Passwords do not match');
    return first;
  }
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  return input.split(/\r?\n/)[0];
}

async function main() {
  const { values } = parseArgs({
    options: { email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' } },
  });

  const password = await readPassword();
  const parsed = createUserBody.safeParse({ ...values, password });
  if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));

  const user = await createUser(parsed.data);
  console.log(`Created ${user.role} ${user.email} (id ${user.id})`);
}

main()
  .catch((err) => {
    const duplicate = err.name === 'SequelizeUniqueConstraintError';
    console.error(duplicate ? 'A user with this email already exists' : `Could not create user: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
