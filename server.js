const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, "public"))); // frontend রাখার ফোল্ডার

// রুমগুলো ধরে রাখব
const rooms = {};

io.on("connection", (socket) => {
  console.log("New user connected:", socket.id);

  socket.on("joinRoom", ({ roomId, playerName }) => {
    if (!rooms[roomId]) {
      rooms[roomId] = { players: [], roles: [], scores: {} };
    }

    const room = rooms[roomId];

    // limit 4 players
    if (room.players.length >= 4) {
      socket.emit("roomFull");
      return;
    }

    room.players.push({ id: socket.id, name: playerName });
    room.scores[socket.id] = 0;

    socket.join(roomId);

    io.to(roomId).emit("roomUpdate", { players: room.players });

    // যদি ৪ জন পূর্ণ হয়, তাহলে রোল বিতরণ
    if (room.players.length === 4) {
      const roles = [60, 70, 80, 90].sort(() => Math.random() - 0.5);
      room.roles = roles;

      room.players.forEach((p, i) => {
        io.to(p.id).emit("roleAssigned", { role: roles[i], playerId: p.id });
      });

      io.to(roomId).emit("gameStart");
    }
  });

  // পুলিশ guess করলে
  socket.on("makeGuess", ({ roomId, guessId, targetRole }) => {
    const room = rooms[roomId];
    if (!room) return;

    const actualIdx = room.roles.findIndex(r => r === targetRole);
    const actualHolder = room.players[actualIdx].id;

    let roundScores = {};

    const babuiIdx = room.roles.findIndex(r => r === 90);
    const policeIdx = room.roles.findIndex(r => r === 80);
    const thiefIdx = room.roles.findIndex(r => r === 60);
    const banditIdx = room.roles.findIndex(r => r === 70);

    if (guessId === actualHolder) {
      roundScores[room.players[babuiIdx].id] = 90;
      roundScores[room.players[policeIdx].id] = 80;
      roundScores[actualHolder] = 0;

      const remaining = room.players.find(
        (p, i) => i !== babuiIdx && i !== policeIdx && p.id !== actualHolder
      );
      roundScores[remaining.id] = room.roles.find((r, i) => room.players[i].id === remaining.id);
    } else {
      roundScores[room.players[babuiIdx].id] = 90;
      roundScores[room.players[policeIdx].id] = 0;
      roundScores[room.players[thiefIdx].id] = 60;
      roundScores[room.players[banditIdx].id] = 70;
    }

    // Update scores
    Object.keys(roundScores).forEach(pid => {
      room.scores[pid] += roundScores[pid];
    });

    io.to(roomId).emit("roundResult", { roundScores, totalScores: room.scores });
  });

  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.id);
    for (let roomId in rooms) {
      const room = rooms[roomId];
      room.players = room.players.filter(p => p.id !== socket.id);
      delete room.scores[socket.id];
      io.to(roomId).emit("roomUpdate", { players: room.players });
    }
  });
});

server.listen(3000, () => {
  console.log("Server running on http://localhost:3000");
});
