const fs = process.getBuiltinModule('node:fs');
const path = process.getBuiltinModule('node:path');

function prepareIsolatedStyles(target) {
  // Dependency junctions in isolated copies are traversed by Tailwind's broad
  // source glob. Exclude them and generated output explicitly, so compiling
  // styles cannot recursively scan its own output. Production CSS is untouched.
  fs.appendFileSync(path.join(target, 'app/globals.css'), '\n@source not "../node_modules";\n@source not "../.next";\n');
}
module.exports = { prepareIsolatedStyles };
