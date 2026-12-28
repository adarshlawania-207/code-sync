// Shared starter documents keep the browser and Node server in agreement.
export const starterCode = {
  JavaScript: `// Welcome to CodeSync
// Open this room with your team and start building.

function greet(name) {
  return "Hello, " + name + "!";
}

console.log(greet("world"));
`,
  Python: `# Welcome to CodeSync
# Open this room with your team and start building.

def greet(name):
    return "Hello, " + name + "!"

print(greet("world"))
`,
  C: `// Welcome to CodeSync
#include <stdio.h>

int main(void) {
    printf("Hello, world!\\n");
    return 0;
}
`,
  'C++': `// Welcome to CodeSync
#include <iostream>

int main() {
    std::cout << "Hello, world!" << std::endl;
    return 0;
}
`,
};

export const fileNames = {
  JavaScript: 'main.js',
  Python: 'main.py',
  C: 'main.c',
  'C++': 'main.cpp',
};

export const languages = Object.keys(starterCode);
