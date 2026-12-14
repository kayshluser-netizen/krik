const express = require('express');
const http = require('http');
const socketIo = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

let players = {};
let gameState = 'waiting';
let finishOrder = [];

// ==================== ЛОГИКА ИГРЫ ====================
io.on('connection', (socket) => {
    socket.on('register', (nick, callback) => {
        if (gameState !== 'waiting') {
            return callback({ success: false, message: 'Игра уже началась!' });
        }
        const isUnique = !Object.values(players).some(p => p.nick === nick);
        if (isUnique && nick.trim()) {
            players[socket.id] = { nick: nick.trim(), progress: 0 };
            callback({ success: true });
            io.emit('playerList', Object.values(players));
        } else {
            callback({ success: false, message: 'Ник занят или пустой!' });
        }
    });

    socket.on('startGame', () => {
        if (Object.keys(players).length === 0) return;
        gameState = 'playing';
        finishOrder = [];
        Object.keys(players).forEach(id => players[id].progress = 0);
        io.emit('gameStarted', Object.values(players));
    });

    socket.on('volume', (data) => {
        if (gameState !== 'playing' || !players[socket.id]) return;
        players[socket.id].progress += (data.volume / 255) * 1.5;
        
        if (players[socket.id].progress >= 100) {
            players[socket.id].progress = 100;
            finishOrder.push(players[socket.id].nick);
            if (finishOrder.length === 1) {
                gameState = 'finished';
                io.emit('gameFinished', { players: Object.values(players), podium: finishOrder });
            }
        }
        io.emit('updateProgress', players[socket.id]);
    });

    socket.on('resetGame', () => {
        gameState = 'waiting';
        players = {};
        finishOrder = [];
        io.emit('playerList', []);
        io.emit('gameReset');
    });

    socket.on('disconnect', () => {
        if (players[socket.id]) {
            delete players[socket.id];
            io.emit('playerList', Object.values(players));
        }
    });
});

// ==================== HTML СТРАНИЦЫ ====================

// ЭКРАН ОПЕРАТОРА
const operatorHTML = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<title>Оператор - Кричи-Беги</title>
<style>
  body { font-family: sans-serif; text-align: center; background: #f4f4f9; padding: 20px; margin: 0; }
  .controls { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; margin: 20px 0; }
  button { padding: 15px 25px; font-size: 18px; border: none; border-radius: 8px; cursor: pointer; font-weight: bold; }
  .btn-start { background: #28a745; color: white; }
  .btn-start:disabled { background: #ccc; cursor: not-allowed; }
  .btn-viewer { background: #007bff; color: white; }
  .btn-qr { background: #6c757d; color: white; }
  .btn-reset { background: #dc3545; color: white; }
  #qrBlock { margin: 20px auto; padding: 20px; background: white; border-radius: 10px; display: inline-block; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
  #qrBlock.hidden { display: none; }
  #qr { display: block; margin: 0 auto 10px; }
  ul { list-style: none; padding: 0; max-width: 500px; margin: 20px auto; }
  li { background: white; margin: 5px 0; padding: 12px; border-radius: 5px; box-shadow: 0 2px 5px rgba(0,0,0,0.1); font-size: 20px; text-align: left; }
</style>
</head>
<body>
  <h1>🎛️ Панель Оператора</h1>
  
  <div class="controls">
    <button class="btn-viewer" onclick="openViewer()">📺 Открыть экран зрителя</button>
    <button class="btn-qr" onclick="toggleQR()">🔲 Скрыть/Показать QR</button>
    <button class="btn-reset" onclick="resetGame()">🔄 Сброс</button>
  </div>

  <div id="qrBlock">
    <p><strong>Отсканируйте QR-код для подключения:</strong></p>
    <img id="qr" src="" alt="QR Code" width="250">
    <p id="url" style="word-break: break-all; color: #666;"></p>
  </div>
  
  <button class="btn-start" id="startBtn" disabled>▶️ НАЧАТЬ ИГРУ</button>
  
  <h2>Участники (<span id="count">0</span>):</h2>
  <ul id="playerList"></ul>

  <script src="/socket.io/socket.io.js"></script>
  <script>
    const socket = io();
    const startBtn = document.getElementById('startBtn');
    const playerList = document.getElementById('playerList');
    const count = document.getElementById('count');
    const qrBlock = document.getElementById('qrBlock');
    
    const userUrl = window.location.origin + '/user';
    document.getElementById('qr').src = 'https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=' + encodeURIComponent(userUrl);
    document.getElementById('url').innerText = userUrl;

    function openViewer() {
      window.open('/viewer', '_blank', 'noopener');
    }
    function toggleQR() {
      qrBlock.classList.toggle('hidden');
    }
    function resetGame() {
      if (confirm('Сбросить игру? Все участники будут удалены.')) {
        socket.emit('resetGame');
        startBtn.disabled = true;
        startBtn.innerText = '▶️ НАЧАТЬ ИГРУ';
      }
    }

    socket.on('playerList', (players) => {
      playerList.innerHTML = '';
      players.forEach(p => {
        const li = document.createElement('li');
        li.innerText = '🏃 ' + p.nick;
        playerList.appendChild(li);
      });
      count.innerText = players.length;
      startBtn.disabled = players.length === 0;
    });

    socket.on('gameReset', () => {
      playerList.innerHTML = '';
      count.innerText = 0;
    });

    startBtn.onclick = () => {
      socket.emit('startGame');
      startBtn.disabled = true;
      startBtn.innerText = '🔥 ИГРА ИДЁТ...';
    };
  </script>
</body>
</html>`;

// ЭКРАН ЗРИТЕЛЕЙ
const viewerHTML = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<title>Зрители - Гонка</title>
<style>
  body { font-family: sans-serif; background: #1a1a2e; color: white; margin: 0; padding: 20px; min-height: 100vh; }
  h1 { text-align: center; font-size: 3em; margin: 20px 0; }
  #track { max-width: 1200px; margin: 30px auto; }
  .player-bar { display: flex; align-items: center; margin-bottom: 15px; }
  .nick { width: 180px; font-size: 22px; text-align: right; margin-right: 15px; font-weight: bold; }
  .bar-bg { flex: 1; height: 45px; background: #333; border-radius: 22px; position: relative; overflow: hidden; }
  .bar-fill { height: 100%; background: linear-gradient(90deg, #ff416c, #ff4b2b); width: 0%; transition: width 0.1s linear; border-radius: 22px; display: flex; align-items: center; justify-content: flex-end; padding-right: 10px; font-weight: bold; }
  .runner { position: absolute; right: -5px; top: 50%; transform: translateY(-50%); font-size: 30px; }
  #waiting { text-align: center; font-size: 2em; margin-top: 100px; color: #888; }
  #podium { display: none; text-align: center; margin-top: 50px; }
  .podium-container { display: flex; justify-content: center; align-items: flex-end; height: 350px; margin-top: 30px; }
  .step { width: 180px; margin: 0 15px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; border-radius: 15px 15px 0 0; padding-bottom: 20px; box-shadow: 0 5px 20px rgba(0,0,0,0.3); }
  .step-1 { height: 250px; background: linear-gradient(180deg, #ffd700, #ffaa00); color: black; }
  .step-2 { height: 180px; background: linear-gradient(180deg, #e0e0e0, #a0a0a0); color: black; }
  .step-3 { height: 130px; background: linear-gradient(180deg, #cd7f32, #8b4513); color: white; }
  .medal { font-size: 60px; margin-bottom: 10px; }
  .p-nick { font-size: 26px; font-weight: bold; }
  .p-percent { font-size: 18px; margin-top: 5px; opacity: 0.9; }
  h2 { font-size: 2.5em; margin-top: 40px; }
</style>
</head>
<body>
  <h1>🏁 КРИЧИ-БЕГИ 🏁</h1>
  <div id="waiting">⏳ Ожидание начала игры...</div>
  <div id="track" style="display:none;"></div>
  
  <div id="podium">
    <h2>🏆 РЕЗУЛЬТАТЫ 🏆</h2>
    <div class="podium-container" id="podiumContainer"></div>
  </div>

  <script src="/socket.io/socket.io.js"></script>
  <script>
    const socket = io();
    const track = document.getElementById('track');
    const podium = document.getElementById('podium');
    const podiumContainer = document.getElementById('podiumContainer');
    const waiting = document.getElementById('waiting');
    let playerElements = {};

    socket.on('gameStarted', (players) => {
      waiting.style.display = 'none';
      podium.style.display = 'none';
      track.style.display = 'block';
      track.innerHTML = '';
      playerElements = {};
      players.forEach(p => {
        const div = document.createElement('div');
        div.className = 'player-bar';
        div.innerHTML = '<div class="nick">' + p.nick + '</div>' +
          '<div class="bar-bg"><div class="bar-fill" id="fill-' + p.nick + '"><span class="runner">🏃</span></div></div>';
        track.appendChild(div);
        playerElements[p.nick] = document.getElementById('fill-' + p.nick);
      });
    });

    socket.on('updateProgress', (player) => {
      if (playerElements[player.nick]) {
        playerElements[player.nick].style.width = player.progress + '%';
      }
    });

    socket.on('gameFinished', (data) => {
      track.style.display = 'none';
      podium.style.display = 'block';
      podiumContainer.innerHTML = '';
      
      const sorted = data.players.sort((a, b) => b.progress - a.progress);
      const top3 = [
        { nick: data.podium[0], place: 1, cls: 'step-1', medal: '🥇', percent: 100 },
        { nick: sorted[1]?.nick || '-', place: 2, cls: 'step-2', medal: '🥈', percent: sorted[1] ? Math.round(sorted[1].progress) : 0 },
        { nick: sorted[2]?.nick || '-', place: 3, cls: 'step-3', medal: '🥉', percent: sorted[2] ? Math.round(sorted[2].progress) : 0 }
      ];

      [top3[1], top3[0], top3[2]].forEach(p => {
        const step = document.createElement('div');
        step.className = 'step ' + p.cls;
        step.innerHTML = '<div class="medal">' + p.medal + '</div>' +
          '<div class="p-nick">' + p.nick + '</div>' +
          '<div class="p-percent">' + p.percent + '%</div>';
        podiumContainer.appendChild(step);
      });
    });

    socket.on('gameReset', () => {
      waiting.style.display = 'block';
      podium.style.display = 'none';
      track.style.display = 'none';
      track.innerHTML = '';
    });
  </script>
</body>
</html>`;

// ЭКРАН ПОЛЬЗОВАТЕЛЯ (гостя)
const userHTML = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Кричи-Беги</title>
<style>
  body { font-family: sans-serif; text-align: center; background: linear-gradient(135deg, #2c3e50, #4a6572); color: white; padding: 20px; margin: 0; min-height: 100vh; display: flex; flex-direction: column; justify-content: center; align-items: center; }
  input { padding: 15px; font-size: 20px; width: 80%; max-width: 300px; border-radius: 8px; border: none; margin-bottom: 20px; text-align: center; }
  button { padding: 15px 30px; font-size: 20px; background: #e74c3c; color: white; border: none; border-radius: 8px; cursor: pointer; }
  #meter { width: 80%; max-width: 300px; height: 30px; background: #34495e; margin: 30px auto; border-radius: 15px; overflow: hidden; }
  #meter-fill { height: 100%; width: 0%; background: #2ecc71; transition: width 0.05s linear; }
  #status { font-size: 18px; margin-top: 20px; color: #bdc3c7; }
  .hidden { display: none; }
  h1 { font-size: 2em; }
</style>
</head>
<body>
  <div id="loginScreen">
    <h1>🎤 Введи свой НИК</h1>
    <input type="text" id="nickInput" placeholder="Твой уникальный ник" maxlength="15">
    <br>
    <button onclick="register()">ВОЙТИ</button>
    <p id="error" style="color: #ff6b6b; min-height: 20px;"></p>
  </div>

  <div id="gameScreen" class="hidden">
    <h1 id="myNick"></h1>
    <p style="font-size: 1.3em;">КРИЧИ В ТЕЛЕФОН, ЧТОБЫ БЕЖАТЬ!</p>
    <div id="meter"><div id="meter-fill"></div></div>
    <p id="status">⏳ Ожидание старта...</p>
  </div>

  <script src="/socket.io/socket.io.js"></script>
  <script>
    const socket = io();
    const loginScreen = document.getElementById('loginScreen');
    const gameScreen = document.getElementById('gameScreen');
    const nickInput = document.getElementById('nickInput');
    const errorText = document.getElementById('error');
    const statusText = document.getElementById('status');
    const meterFill = document.getElementById('meter-fill');

    function register() {
      const nick = nickInput.value.trim();
      if (!nick) { errorText.innerText = 'Введите ник!'; return; }
      socket.emit('register', nick, (res) => {
        if (res.success) {
          loginScreen.classList.add('hidden');
          gameScreen.classList.remove('hidden');
          document.getElementById('myNick').innerText = '🏃 ' + nick;
          startMic();
        } else {
          errorText.innerText = res.message;
        }
      });
    }

    function startMic() {
      navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
        const audioContext = new AudioContext();
        const source = audioContext.createMediaStreamSource(stream);
        const analyser = audioContext.createAnalyser();
        source.connect(analyser);
        analyser.fftSize = 256;
        const bufferLength = analyser.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLength);

        function checkVolume() {
          analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < bufferLength; i++) sum += dataArray[i];
          let average = sum / bufferLength;
          
          socket.emit('volume', { volume: average });
          meterFill.style.width = (average / 255 * 100) + '%';
          
          if (average > 100) meterFill.style.background = '#e74c3c';
          else if (average > 50) meterFill.style.background = '#f1c40f';
          else meterFill.style.background = '#2ecc71';

          requestAnimationFrame(checkVolume);
        }
        checkVolume();
      }).catch(err => {
        statusText.innerText = "❌ Разрешите доступ к микрофону!";
      });
    }

    socket.on('gameStarted', () => { statusText.innerText = "🏁 СТАРТ! КРИЧИ! 🏁"; });
    socket.on('gameFinished', (data) => { 
      const me = data.players.find(p => p.nick === document.getElementById('myNick').innerText.replace('🏃 ', ''));
      statusText.innerText = '🏁 Финиш! Ты преодолел: ' + Math.round(me.progress) + '%'; 
    });
    socket.on('gameReset', () => { location.reload(); });
  </script>
</body>
</html>`;

// ==================== МАРШРУТЫ ====================
app.get('/', (req, res) => res.send(operatorHTML));
app.get('/viewer', (req, res) => res.send(viewerHTML));
app.get('/user', (req, res) => res.send(userHTML));

// ==================== ЗАПУСК ====================
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`\n🚀 Сервер запущен на порту ${PORT}`);
    console.log(`📱 После деплоя адреса будут вида:`);
    console.log(`   Оператор: https://ваш-проект.onrender.com/`);
    console.log(`   Зрители:  https://ваш-проект.onrender.com/viewer`);
    console.log(`   Гости:    https://ваш-проект.onrender.com/user\n`);
});