const fs = require('fs');

// Fix OperatorMatchingScreen.tsx
let content = fs.readFileSync('c:/TICS/frontend/src/screens/operator/OperatorMatchingScreen.tsx', 'utf8');
content = content.replace('router.pop()', 'router.back()');
fs.writeFileSync('c:/TICS/frontend/src/screens/operator/OperatorMatchingScreen.tsx', content);
console.log('Fixed OperatorMatchingScreen.tsx');

// Fix TravelRequestOperatorDetailsScreen.tsx
content = fs.readFileSync('c:/TICS/frontend/src/screens/operator/TravelRequestOperatorDetailsScreen.tsx', 'utf8');
content = content.replace('router.pop()', 'router.back()');
content = content.replace('name="map-pin"', 'name="map"');
fs.writeFileSync('c:/TICS/frontend/src/screens/operator/TravelRequestOperatorDetailsScreen.tsx', content);
console.log('Fixed TravelRequestOperatorDetailsScreen.tsx');