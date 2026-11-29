FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
ENV PORT=80 DATA_DIR=/app/data
EXPOSE 80
CMD ["node", "server.js"]
