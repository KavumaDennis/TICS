import re

with open('c:/TICS/frontend/src/screens/operator/OperatorMatchingScreen.tsx', 'r') as f:
    content = f.read()

new_content = content.replace("router.pop()", "router.back()")

with open('c:/TICS/frontend/src/screens/operator/OperatorMatchingScreen.tsx', 'w') as f:
    f.write(new_content)

print('Done replacing router.pop with router.back in OperatorMatchingScreen.tsx')