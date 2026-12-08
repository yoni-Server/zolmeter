FROM node:22-alpine
WORKDIR /app
COPY . .
ENV NO_OPEN=1 PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
