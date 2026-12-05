// electron-builder afterSign hook. Order matters: the widget is embedded (and
// the bundle re-sealed) first, then the final bundle is notarized and stapled.
// See embed-widget.cjs and notarize.cjs.
const embedWidget = require('./embed-widget.cjs').default;
const notarize = require('./notarize.cjs').default;

exports.default = async function afterSign(context) {
  await embedWidget(context);
  await notarize(context);
};
