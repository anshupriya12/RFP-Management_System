// Every prompt the app uses, by name. A new version is a new file (e.g. draftRfp.v2.js);
// old versions stay so stored ai_calls rows can always be traced to their exact text.
module.exports = {
  draftRfp: require('./draftRfp.v2'),
  scoreReply: require('./scoreReply.v1'),
  extractProposal: require('./extractProposal.v2'),
};
