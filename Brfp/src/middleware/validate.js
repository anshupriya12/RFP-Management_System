// validate({ body, params }) checks the request against Zod schemas before the controller
// runs. Invalid requests get 400 VALIDATION_ERROR with one entry per problem; valid ones
// continue with the parsed values (unknown body fields removed, ids converted to numbers).
const AppError = require('../utils/AppError');

function validate(schemas) {
  return (req, res, next) => {
    const errors = [];

    for (const location of ['params', 'body']) {
      const schema = schemas[location];
      if (!schema) continue;

      const result = schema.safeParse(req[location] ?? {});
      if (result.success) {
        req[location] = result.data;
      } else {
        for (const issue of result.error.issues) {
          errors.push({ field: issue.path.join('.') || location, message: issue.message });
        }
      }
    }

    if (errors.length) {
      // The first problem doubles as the summary message.
      return next(new AppError(400, 'VALIDATION_ERROR', errors[0].message, { errors }));
    }
    next();
  };
}

module.exports = validate;
