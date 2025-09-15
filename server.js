// server.js
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(express.static(path.join(__dirname, "public")));

const rooms = {};

function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

function getRoleName(value) {
  const names = { 60: 'চোর', 70: 'ডাকাত', 80: 'পুলিশ', 90: 'বাবুই নেতা' };
  return names[value] || '';
}

io.on("connection", (socket) => {
  console.log("New user connected:", socket.id);

  socket.on("joinRoom", ({ roomId, playerName }) => {
    if (!rooms[roomId]) {
      rooms[roomId] = { 
        players: [], 
        roles: [], 
        scores: {}, 
        currentTarget: null,
        state: 'waiting' // waiting, rolesAssigned, babuiRevealed, targetChosen, policeRevealed, guessMade, roundEnd
      };
    }

    const room = rooms[roomId];

    if (room.players.length >= 4) {
      socket.emit("roomFull");
      return;
    }

    // Check if player already joined
    const existing = room.players.find(p => p.id === socket.id);
    if (existing) return;

    room.players.push({ id: socket.id, name: playerName });
    room.scores[socket.id] = 0;

    socket.join(roomId);
    socket.roomId = roomId; // store for disconnect

    io.to(roomId).emit("roomUpdate", { 
      players: room.players.map(p => ({ id: p.id, name: p.name })),
      state: room.state
    });

    socket.emit("joinedRoom", { roomId, yourId: socket.id });

    if (room.players.length === 4 && room.state === 'waiting') {
      // Shuffle and assign roles
      const roleValues = [60, 70, 80, 90];
      shuffle(roleValues);
      room.roles = roleValues; // roles[i] for players[i]

      room.players.forEach((p, i) => {
        const roleObj = {
          value: roleValues[i],
          name: getRoleName(roleValues[i]),
          num: roleValues[i].toString()
        };
        io.to(p.id).emit("roleAssigned", { role: roleObj, playerIndex: i });
      });

      room.state = 'rolesAssigned';
      io.to(roomId).emit("gameStart", { message: "রোলস বিতরণ সম্পন্ন! বাবুই নেতা প্রকাশ করুন।" });
    }
  });

  // Babui reveals (only babui can emit)
  socket.on("revealBabui", () => {
    const roomId = socket.roomId;
    const room = rooms[roomId];
    if (!room || room.state !== 'rolesAssigned') return;

    const babuiIdx = room.roles.findIndex(r => r === 90);
    if (room.players[babuiIdx].id !== socket.id) {
      socket.emit("error", { message: "শুধুমাত্র বাবুই নেতা এটি করতে পারেন!" });
      return;
    }

    room.state = 'babuiRevealed';
    io.to(roomId).emit("babuiRevealed", { babuiIndex: babuiIdx, message: "বাবুই নেতা প্রকাশিত!" });
  });

  // Babui chooses target
  socket.on("babuiChoice", ({ targetRole }) => {
    const roomId = socket.roomId;
    const room = rooms[roomId];
    if (!room || room.state !== 'babuiRevealed') return;

    const babuiIdx = room.roles.findIndex(r => r === 90);
    if (room.players[babuiIdx].id !== socket.id) return;

    room.currentTarget = targetRole;
    room.state = 'targetChosen';
    io.to(roomId).emit("targetChosen", { targetRole, message: `বাবুই ${getRoleName(targetRole)} কে টার্গেট করেছেন! পুলিশ প্রকাশ করুন।` });
  });

  // Police reveals
  socket.on("revealPolice", () => {
    const roomId = socket.roomId;
    const room = rooms[roomId];
    if (!room || room.state !== 'targetChosen') return;

    const policeIdx = room.roles.findIndex(r => r === 80);
    if (room.players[policeIdx].id !== socket.id) {
      socket.emit("error", { message: "শুধুমাত্র পুলিশ এটি করতে পারেন!" });
      return;
    }

    room.state = 'policeRevealed';
    io.to(roomId).emit("policeRevealed", { policeIndex: policeIdx, message: "পুলিশ প্রকাশিত! এখন অনুমান করুন।" });
  });

  // Police makes guess
  socket.on("makeGuess", ({ guessIndex }) => {
    const roomId = socket.roomId;
    const room = rooms[roomId];
    if (!room || room.state !== 'policeRevealed') return;

    const policeIdx = room.roles.findIndex(r => r === 80);
    if (room.players[policeIdx].id !== socket.id) return;

    const targetRole = room.currentTarget;
    const actualIdx = room.roles.findIndex(r => r === targetRole);

    let roundScores = {};
    const babuiIdx = room.roles.findIndex(r => r === 90);
    const thiefIdx = room.roles.findIndex(r => r === 60);
    const banditIdx = room.roles.findIndex(r => r === 70);

    let isCorrect = guessIndex === actualIdx;
    let message, resultClass;

    if (isCorrect) {
      roundScores[room.players[babuiIdx].id] = 90;
      roundScores[room.players[policeIdx].id] = 80;
      roundScores[room.players[actualIdx].id] = 0;

      // Remaining player: the one not babui, police, actual (which is the other criminal)
      const remainingIdx = [0,1,2,3].find(idx => idx !== babuiIdx && idx !== policeIdx && idx !== actualIdx);
      roundScores[room.players[remainingIdx].id] = room.roles[remainingIdx];

      message = "সঠিক অনুমান! ✅";
      resultClass = "bg-green-100 border-green-300 text-green-800";
    } else {
      roundScores[room.players[babuiIdx].id] = 90;
      roundScores[room.players[policeIdx].id] = 0;
      roundScores[room.players[thiefIdx].id] = 60;
      roundScores[room.players[banditIdx].id] = 70;

      message = "ভুল অনুমান! ❌";
      resultClass = "bg-red-100 border-red-300 text-red-800";
    }

    // Update scores
    Object.entries(roundScores).forEach(([pid, score]) => {
      room.scores[pid] = (room.scores[pid] || 0) + score;
    });

    room.state = 'roundEnd';
    io.to(roomId).emit("roundResult", { 
      roundScores, 
      totalScores: room.scores,
      isCorrect,
      actualIndex: actualIdx,
      message,
      resultClass 
    });

    // Reveal all roles
    io.to(roomId).emit("revealAll", { roles: room.roles });
  });

  socket.on("nextRound", () => {
    const roomId = socket.roomId;
    const room = rooms[roomId];
    if (!room || room.state !== 'roundEnd') return;

    // Reset state
    room.currentTarget = null;
    room.state = 'rolesAssigned'; 
    // For next round, reshuffle roles
    const roleValues = [60, 70, 80, 90];
    shuffle(roleValues);
    room.roles = roleValues;

    room.players.forEach((p, i) => {
      const roleObj = {
        value: roleValues[i],
        name: getRoleName(roleValues[i]),
        num: roleValues[i].toString()
      };
      io.to(p.id).emit("roleAssigned", { role: roleObj, playerIndex: i });
    });

    io.to(roomId).emit("nextRoundStart", { message: "পরবর্তী রাউন্ড শুরু! রোলস বিতরণ সম্পন্ন! বাবুই নেতা প্রকাশ করুন।" });
  });

  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.id);
    if (socket.roomId) {
      const room = rooms[socket.roomId];
      if (room) {
        room.players = room.players.filter(p => p.id !== socket.id);
        delete room.scores[socket.id];
        io.to(socket.roomId).emit("roomUpdate", { players: room.players });
        if (room.players.length === 0) {
          delete rooms[socket.roomId];
        }
      }
    }
  });
});

server.listen(3000, () => {
  console.log("Server running on http://localhost:3000");
});