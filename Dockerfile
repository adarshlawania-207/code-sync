FROM node:22-alpine

WORKDIR /app

# Install development dependencies too: Vite is needed for the production build.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3001
EXPOSE 3001

CMD ["npm", "start"]
