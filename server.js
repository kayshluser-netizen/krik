const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// ==================== СОСТОЯНИЕ ИГРЫ ====================
let players = {};
let gameState = 'waiting';
let finishOrder = [];
let speedMultiplier = 1.0;
let showQRonViewer = false;
let backgroundImage = null;
let showAllResults = false; // Показывать ли все результаты на viewer
const MAX_PLAYERS = 20;

const colorPalette = [
  ['#ff416c', '#ff4b2b'],
  ['#4facfe', '#00f2fe'],
  ['#f093fb', '#f5576c'],
  ['#43e97b', '#38f9d7'],
  ['#fa709a', '#fee140'],
  ['#30cfd0', '#330867'],
  ['#a8edea', '#fed6e3'],
  ['#ff9a9e', '#fecfef'],
  ['#ffecd2', '#fcb69f'],
  ['#84fab0', '#8fd3f4'],
  ['#cfd9df', '#e2ebf0'],
  ['#a1c4fd', '#c2e9fb'],
];

function getRandomColor() {
  return colorPalette[Math.floor(Math.random() * colorPalette.length)];
}

// ==================== SOCKET.IO ЛОГИКА ====================
io.on('connection', (socket) => {
  console.log('Подключен:', socket.id);

  socket.on('register', (nick, callback) => {
    if (gameState !== 'waiting') {
      return callback({ success: false, message: 'Игра уже началась!' });
    }
    const trimmed = nick.trim();
    if (!trimmed) return callback({ success: false, message: 'Введите ник!' });
    
    if (Object.keys(players).length >= MAX_PLAYERS) {
      return callback({ success: false, message: 'Достигнут лимит участников (макс. ' + MAX_PLAYERS + ')!' });
    }
    
    const taken = Object.values(players).some(p => p.nick === trimmed);
    if (taken) {
      return callback({ success: false, message: 'Этот ник уже занят!' });
    }
    
    const color = getRandomColor();
    players[socket.id] = { 
      nick: trimmed, 
      progress: 0, 
      color: color,
      randomPos: {
        left: Math.random() * 80 + 5,
        top: Math.random() * 70 + 10
      }
    };
    
    socket.data.nick = trimmed;
    socket.data.role = 'player';
    
    callback({ success: true });
    io.emit('playerList', Object.values(players));
    io.emit('gameState', { state: gameState, players: Object.values(players), finishOrder });
  });

  socket.on('startGame', () => {
    if (Object.keys(players).length === 0) return;
    gameState = 'playing';
    finishOrder = [];
    showAllResults = false;
    Object.keys(players).forEach(id => players[id].progress = 0);
    io.emit('gameState', { state: gameState, players: Object.values(players), finishOrder });
    io.emit('resultsMode', { showAll: false });
  });

  // СБРОС — игроки остаются, только обнуляем прогресс
  socket.on('resetGame', () => {
    gameState = 'waiting';
    finishOrder = [];
    showAllResults = false;
    speedMultiplier = 1.0;
    showQRonViewer = false;
    backgroundImage = null;
    
    // Обнуляем прогресс, но НЕ удаляем игроков
    Object.keys(players).forEach(id => {
      players[id].progress = 0;
      // Новые случайные позиции для красивого "разброса"
      players[id].randomPos = {
        left: Math.random() * 80 + 5,
        top: Math.random() * 70 + 10
      };
    });
    
    io.emit('gameState', { state: gameState, players: Object.values(players), finishOrder: [] });
    io.emit('playerList', Object.values(players));
    io.emit('settingsUpdate', { speed: speedMultiplier, showQR: showQRonViewer, bg: backgroundImage });
    io.emit('resultsMode', { showAll: false });
  });

  // Полный сброс — удаляет всех игроков
  socket.on('fullReset', () => {
    gameState = 'waiting';
    players = {};
    finishOrder = [];
    showAllResults = false;
    speedMultiplier = 1.0;
    showQRonViewer = false;
    backgroundImage = null;
    io.emit('gameState', { state: gameState, players: [], finishOrder: [] });
    io.emit('playerList', []);
    io.emit('settingsUpdate', { speed: speedMultiplier, showQR: showQRonViewer, bg: backgroundImage });
    io.emit('resultsMode', { showAll: false });
  });

  socket.on('volume', (data) => {
    if (gameState !== 'playing' || !players[socket.id]) return;
    const increment = (data.volume / 255) * 1.5 * speedMultiplier;
    players[socket.id].progress = Math.min(100, players[socket.id].progress + increment);
    
    if (players[socket.id].progress >= 100 && !finishOrder.includes(players[socket.id].nick)) {
      finishOrder.push(players[socket.id].nick);
      if (finishOrder.length === 1) {
        gameState = 'finished';
      }
    }
    io.emit('playerUpdate', players[socket.id]);
    if (gameState === 'finished') {
      io.emit('gameState', { state: gameState, players: Object.values(players), finishOrder });
    }
  });

  socket.on('setSpeed', (value) => {
    speedMultiplier = parseFloat(value);
    io.emit('settingsUpdate', { speed: speedMultiplier, showQR: showQRonViewer, bg: backgroundImage });
  });

  socket.on('toggleViewerQR', (show) => {
    showQRonViewer = show;
    io.emit('settingsUpdate', { speed: speedMultiplier, showQR: showQRonViewer, bg: backgroundImage });
  });

  socket.on('setBackground', (dataUrl) => {
    backgroundImage = dataUrl;
    io.emit('settingsUpdate', { speed: speedMultiplier, showQR: showQRonViewer, bg: backgroundImage });
  });

  // Переключение режима результатов
  socket.on('toggleAllResults', () => {
    showAllResults = !showAllResults;
    io.emit('resultsMode', { showAll: showAllResults });
  });

  socket.on('disconnect', () => {
    if (players[socket.id]) {
      delete players[socket.id];
      io.emit('playerList', Object.values(players));
      io.emit('gameState', { state: gameState, players: Object.values(players), finishOrder });
    }
  });
});

// ==================== HTML СТРАНИЦЫ ====================

const operatorHTML = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Оператор - Кричи-Беги</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { 
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; 
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); 
    color: white; min-height: 100vh; padding: 20px;
    background-size: cover; background-position: center; background-attachment: fixed;
  }
  .container { max-width: 1200px; margin: 0 auto; }
  h1 { text-align: center; font-size: 2.5em; margin-bottom: 30px; text-shadow: 2px 2px 4px rgba(0,0,0,0.3); }
  .main-layout { display: grid; grid-template-columns: 1fr 300px; gap: 30px; align-items: start; }
  .controls-section { background: rgba(255,255,255,0.1); backdrop-filter: blur(10px); padding: 25px; border-radius: 20px; }
  .controls { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; margin-bottom: 25px; }
  button { padding: 14px 22px; font-size: 15px; border: none; border-radius: 12px; cursor: pointer; font-weight: bold; transition: all 0.3s; box-shadow: 0 4px 15px rgba(0,0,0,0.2); }
  button:hover { transform: translateY(-2px); box-shadow: 0 6px 20px rgba(0,0,0,0.3); }
  button:disabled { opacity: 0.5; cursor: not-allowed; transform: none; }
  .btn-start { background: linear-gradient(135deg, #28a745, #20c997); color: white; }
  .btn-qr { background: linear-gradient(135deg, #6c757d, #495057); color: white; }
  .btn-qr-viewer { background: linear-gradient(135deg, #17a2b8, #138496); color: white; }
  .btn-reset { background: linear-gradient(135deg, #dc3545, #c82333); color: white; }
  .btn-full-reset { background: linear-gradient(135deg, #721c24, #5a141c); color: white; font-size: 13px; padding: 10px 15px; }
  .btn-viewer { background: linear-gradient(135deg, #007bff, #0056b3); color: white; }
  .btn-results { background: linear-gradient(135deg, #ffc107, #e0a800); color: black; }
  .speed-control, .bg-upload { margin: 20px 0; padding: 20px; background: rgba(255,255,255,0.1); border-radius: 15px; text-align: center; }
  .speed-control label { display: block; font-size: 18px; margin-bottom: 10px; font-weight: bold; }
  .speed-slider { width: 100%; height: 8px; border-radius: 5px; background: rgba(255,255,255,0.2); outline: none; -webkit-appearance: none; }
  .speed-slider::-webkit-slider-thumb { -webkit-appearance: none; width: 25px; height: 25px; border-radius: 50%; background: #ffd700; cursor: pointer; }
  .speed-value { text-align: center; font-size: 24px; font-weight: bold; margin-top: 10px; color: #ffd700; }
  .bg-upload input[type="file"] { display: none; }
  .bg-upload-label { display: inline-block; padding: 12px 25px; background: linear-gradient(135deg, #fd7e14, #e8590c); color: white; border-radius: 10px; cursor: pointer; font-weight: bold; }
  .qr-sidebar { background: rgba(255,255,255,0.95); color: #333; padding: 20px; border-radius: 15px; text-align: center; position: sticky; top: 20px; }
  .qr-sidebar.hidden { display: none; }
  #qr { display: block; margin: 10px auto; width: 180px; height: 180px; }
  #url { word-break: break-all; font-size: 11px; color: #666; }
  .stats { margin-top: 25px; }
  .stats h2 { text-align: center; margin-bottom: 20px; font-size: 1.8em; }
  #playerList { list-style: none; max-height: 400px; overflow-y: auto; }
  #playerList li { background: rgba(255,255,255,0.15); margin: 8px 0; padding: 12px 18px; border-radius: 12px; font-size: 17px; display: flex; align-items: center; }
  .count-badge { display: inline-block; background: #ffd700; color: #333; padding: 5px 15px; border-radius: 20px; font-weight: bold; margin-left: 10px; }
  .status-indicator { display: inline-block; padding: 3px 10px; border-radius: 10px; font-size: 12px; margin-left: 8px; font-weight: bold; }
  .status-on { background: #28a745; color: white; }
  .status-off { background: #6c757d; color: white; }
  .reset-row { display: flex; gap: 10px; justify-content: center; margin-top: 15px; }
</style>
</head>
<body>
  <div class="container">
    <h1>🎛️ Панель Оператора</h1>
    <div class="main-layout">
      <div class="controls-section">
        <div class="controls">
          <button class="btn-viewer" onclick="openViewer()">📺 Включить экран зрителей</button>
          <button class="btn-qr-viewer" id="qrViewerBtn" onclick="toggleViewerQR()">
            🔲 Показать QR на экране зрителей
            <span class="status-indicator status-off" id="qrStatus">ВЫКЛ</span>
          </button>
          <button class="btn-results" id="resultsBtn" onclick="toggleAllResults()" disabled>
            📊 Общие результаты
            <span class="status-indicator status-off" id="resultsStatus">ВЫКЛ</span>
          </button>
        </div>

        <div class="speed-control">
          <label for="speedSlider">⚡ Скорость перемещения:</label>
          <input type="range" id="speedSlider" class="speed-slider" min="0.5" max="3" step="0.1" value="1">
          <div class="speed-value">×<span id="speedValue">1.0</span></div>
        </div>

        <div class="bg-upload">
          <label for="bgInput" class="bg-upload-label">🖼️ Загрузить фоновое изображение</label>
          <input type="file" id="bgInput" accept="image/*">
        </div>
        
        <div style="text-align: center; margin: 25px 0;">
          <button class="btn-start" id="startBtn" disabled>▶️ НАЧАТЬ ИГРУ</button>
        </div>

        <div class="reset-row">
          <button class="btn-reset" onclick="resetGame()">🔄 Сброс (игроки остаются)</button>
          <button class="btn-full-reset" onclick="fullReset()">🗑️ Полный сброс (удалить всех)</button>
        </div>
        
        <div class="stats">
          <h2>Участники <span class="count-badge" id="count">0</span> / 20</h2>
          <ul id="playerList"></ul>
        </div>
      </div>

      <div id="qrBlock" class="qr-sidebar">
        <h3>📱 QR для подключения</h3>
        <img id="qr" src="" alt="QR">
        <p id="url"></p>
        <button class="btn-qr" style="margin-top: 15px; width: 100%;" onclick="toggleLocalQR()">Скрыть QR</button>
      </div>
    </div>
  </div>

  <script src="/socket.io/socket.io.js"></script>
  <script>
    const socket = io();
    const startBtn = document.getElementById('startBtn');
    const resultsBtn = document.getElementById('resultsBtn');
    const playerList = document.getElementById('playerList');
    const count = document.getElementById('count');
    const qrBlock = document.getElementById('qrBlock');
    
    const userUrl = window.location.origin + '/user';
    document.getElementById('qr').src = 'https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=' + encodeURIComponent(userUrl);
    document.getElementById('url').innerText = userUrl;

    function openViewer() {
      window.open('/viewer', '_blank', 'noopener');
    }

    let viewerQROn = false;
    function toggleViewerQR() {
      viewerQROn = !viewerQROn;
      const btn = document.getElementById('qrViewerBtn');
      if (viewerQROn) {
        btn.innerHTML = '🔲 Скрыть QR на экране зрителей <span class="status-indicator status-on">ВКЛ</span>';
      } else {
        btn.innerHTML = '🔲 Показать QR на экране зрителей <span class="status-indicator status-off">ВЫКЛ</span>';
      }
      socket.emit('toggleViewerQR', viewerQROn);
    }

    let allResultsOn = false;
    function toggleAllResults() {
      allResultsOn = !allResultsOn;
      const btn = document.getElementById('resultsBtn');
      if (allResultsOn) {
        btn.innerHTML = '📊 Только топ-3 <span class="status-indicator status-on">ВКЛ</span>';
      } else {
        btn.innerHTML = '📊 Общие результаты <span class="status-indicator status-off">ВЫКЛ</span>';
      }
      socket.emit('toggleAllResults');
    }

    function toggleLocalQR() {
      qrBlock.classList.toggle('hidden');
    }

    function resetGame() {
      if (!confirm('Сбросить игру? Игроки останутся, прогресс обнулится.')) return;
      socket.emit('resetGame');
      viewerQROn = false;
      allResultsOn = false;
      document.getElementById('qrViewerBtn').innerHTML = '🔲 Показать QR на экране зрителей <span class="status-indicator status-off">ВЫКЛ</span>';
      document.getElementById('resultsBtn').innerHTML = '📊 Общие результаты <span class="status-indicator status-off">ВЫКЛ</span>';
      resultsBtn.disabled = true;
    }

    function fullReset() {
      if (!confirm('УДАЛИТЬ ВСЕХ игроков? Это действие нельзя отменить!')) return;
      socket.emit('fullReset');
      viewerQROn = false;
      allResultsOn = false;
      document.getElementById('qrViewerBtn').innerHTML = '🔲 Показать QR на экране зрителей <span class="status-indicator status-off">ВЫКЛ</span>';
      document.getElementById('resultsBtn').innerHTML = '📊 Общие результаты <span class="status-indicator status-off">ВЫКЛ</span>';
      resultsBtn.disabled = true;
    }

    const speedSlider = document.getElementById('speedSlider');
    const speedValue = document.getElementById('speedValue');
    speedSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value).toFixed(1);
      speedValue.textContent = val;
      socket.emit('setSpeed', val);
    });

    document.getElementById('bgInput').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) {
        const reader = new FileReader();
        reader.onload = (event) => {
          document.body.style.backgroundImage = 'url(' + event.target.result + ')';
          socket.emit('setBackground', event.target.result);
        };
        reader.readAsDataURL(file);
      }
    });

    startBtn.onclick = () => {
      socket.emit('startGame');
    };

    socket.on('playerList', (players) => {
      playerList.innerHTML = '';
      players.forEach(p => {
        const li = document.createElement('li');
        li.innerHTML = '<span style="display:inline-block;width:20px;height:20px;border-radius:50%;background:linear-gradient(135deg,' + p.color[0] + ',' + p.color[1] + ');margin-right:12px;"></span>' + p.nick;
        playerList.appendChild(li);
      });
      count.innerText = players.length;
    });

    socket.on('gameState', (data) => {
      if (data.state === 'playing') {
        startBtn.disabled = true;
        startBtn.innerText = '🔥 ИГРА ИДЁТ...';
        resultsBtn.disabled = true;
      } else if (data.state === 'waiting') {
        startBtn.disabled = data.players.length === 0;
        startBtn.innerText = '▶️ НАЧАТЬ ИГРУ';
        resultsBtn.disabled = true;
        allResultsOn = false;
        document.getElementById('resultsBtn').innerHTML = '📊 Общие результаты <span class="status-indicator status-off">ВЫКЛ</span>';
      } else if (data.state === 'finished') {
        startBtn.disabled = true;
        startBtn.innerText = '🏁 ИГРА ОКОНЧЕНА';
        resultsBtn.disabled = false;
      }
    });
  </script>
</body>
</html>`;

const viewerHTML = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Зрители - Гонка</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { 
    height: 100%;
    overflow: hidden;
  }
  body { 
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; 
    color: white; 
    padding: 15px 20px;
    display: flex;
    flex-direction: column;
    background: 
      linear-gradient(rgba(26, 26, 46, 0.85), rgba(22, 33, 62, 0.85)),
      url('https://images.unsplash.com/photo-1552674605-db6ffd4facb5?w=1920&q=80') center/cover fixed;
  }
  
  h1 { 
    text-align: center; 
    font-size: clamp(1.5em, 4vh, 3em); 
    margin-bottom: 10px;
    text-shadow: 3px 3px 6px rgba(0,0,0,0.8);
    flex-shrink: 0;
  }
  
  #mainContent {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    position: relative;
  }
  
  #viewerQR { position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%); background: white; padding: 40px; border-radius: 20px; box-shadow: 0 20px 60px rgba(0,0,0,0.8); z-index: 1000; text-align: center; display: none; }
  #viewerQR.show { display: block; animation: zoomIn 0.5s ease; }
  @keyframes zoomIn { from { opacity: 0; transform: translate(-50%, -50%) scale(0.5); } to { opacity: 1; transform: translate(-50%, -50%) scale(1); } }
  #viewerQR h2 { color: #333; margin-bottom: 20px; font-size: 2em; }
  #viewerQR img { display: block; margin: 0 auto 20px; }
  #viewerQR p { color: #666; font-size: 1.2em; }
  .qr-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.7); z-index: 999; display: none; }
  .qr-overlay.show { display: block; }
  
  #randomField { 
    position: relative; 
    width: 100%; 
    flex: 1;
    min-height: 0;
    display: none;
  }
  .random-player { 
    position: absolute; 
    font-size: clamp(30px, 4vh, 50px);
    animation: float 3s ease-in-out infinite; 
    text-shadow: 2px 2px 4px rgba(0,0,0,0.8); 
    transition: all 1s ease; 
  }
  .random-player .name { 
    position: absolute; 
    bottom: -22px; 
    left: 50%; 
    transform: translateX(-50%); 
    font-size: clamp(12px, 1.5vh, 16px);
    font-weight: bold; 
    white-space: nowrap; 
    background: rgba(0,0,0,0.8); 
    padding: 2px 8px; 
    border-radius: 8px; 
  }
  @keyframes float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
  
  #track { 
    flex: 1;
    display: none;
    flex-direction: column;
    justify-content: space-around;
    position: relative;
    min-height: 0;
    padding-right: 20px;
  }
  
  .finish-line { 
    position: absolute; 
    right: 0; 
    top: 0; 
    bottom: 0; 
    width: 12px; 
    background: repeating-linear-gradient(0deg, #fff, #fff 20px, #000 20px, #000 40px); 
    box-shadow: 0 0 20px rgba(255,255,255,0.5); 
    z-index: 10; 
  }
  
  .player-bar { 
    display: flex; 
    align-items: center; 
    flex: 1;
    min-height: 0;
    position: relative; 
    transition: transform 0.3s;
  }
  
  .nick { 
    width: 150px; 
    font-size: clamp(12px, 2vh, 22px);
    text-align: right; 
    margin-right: 15px; 
    font-weight: bold; 
    text-shadow: 2px 2px 4px rgba(0,0,0,0.8);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex-shrink: 0;
  }
  
  .bar-bg { 
    flex: 1; 
    height: 70%;
    max-height: 50px;
    min-height: 20px;
    background: rgba(255,255,255,0.15); 
    border-radius: 25px; 
    position: relative; 
    overflow: hidden;
    box-shadow: inset 0 2px 10px rgba(0,0,0,0.5), 0 0 15px rgba(0,0,0,0.3); 
    backdrop-filter: blur(5px);
  }
  
  .bar-fill { 
    height: 100%; 
    width: 0%; 
    transition: width 0.3s ease; 
    border-radius: 25px; 
    display: flex; 
    align-items: center; 
    justify-content: flex-end; 
    padding-right: 10px; 
    position: relative; 
  }
  .bar-fill::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, transparent, rgba(255,255,255,0.3), transparent); animation: shimmer 2s infinite; }
  @keyframes shimmer { 0% { transform: translateX(-100%); } 100% { transform: translateX(100%); } }
  
.runner { 
  font-size: clamp(20px, 3vh, 35px);
  animation: run 0.3s infinite; 
  z-index: 1; 
  position: relative;
  display: inline-block;
  /* Зеркально отражаем, чтобы смотрел вправо */
  transform: scaleX(-1);
  filter: drop-shadow(2px 2px 4px rgba(0,0,0,0.5));
}

@keyframes run { 
  0%, 100% { transform: translateY(0) scaleX(-1); } 
  25% { transform: translateY(-3px) rotate(-5deg) scaleX(-1); } 
  75% { transform: translateY(-3px) rotate(5deg) scaleX(-1); } 
}
  
  .player-bar.top-1 { transform: scale(1.08); z-index: 5; }
  .player-bar.top-1 .bar-fill { box-shadow: 0 0 25px rgba(255,215,0,0.9), 0 0 50px rgba(255,215,0,0.5); }
  .player-bar.top-2 { transform: scale(1.05); z-index: 4; }
  .player-bar.top-2 .bar-fill { box-shadow: 0 0 20px rgba(192,192,192,0.9), 0 0 40px rgba(192,192,192,0.5); }
  .player-bar.top-3 { transform: scale(1.03); z-index: 3; }
  .player-bar.top-3 .bar-fill { box-shadow: 0 0 15px rgba(205,127,50,0.9), 0 0 30px rgba(205,127,50,0.5); }
  
  #waiting { 
    text-align: center; 
    font-size: clamp(1.5em, 4vh, 2.5em);
    color: #fff; 
    text-shadow: 3px 3px 6px rgba(0,0,0,0.8);
    flex: 1;
    display: none;
    align-items: center;
    justify-content: center;
  }
  
  /* Пьедестал */
  #podium { 
    display: none; 
    text-align: center; 
    flex: 1;
    flex-direction: column;
    justify-content: center;
    min-height: 0;
  }
  .podium-container { 
    display: flex; 
    justify-content: center; 
    align-items: flex-end; 
    height: 60vh; 
    max-height: 400px;
    margin: 20px auto;
  }
  .step { 
    width: clamp(120px, 15vw, 200px);
    margin: 0 10px; 
    display: flex; 
    flex-direction: column; 
    align-items: center; 
    justify-content: flex-end; 
    border-radius: 20px 20px 0 0; 
    padding-bottom: 20px; 
    box-shadow: 0 10px 40px rgba(0,0,0,0.6); 
  }
  .step-1 { height: 70%; background: linear-gradient(180deg, #ffd700, #ffaa00); color: black; animation: riseUp 1s ease 0.3s both; }
  .step-2 { height: 50%; background: linear-gradient(180deg, #e0e0e0, #a0a0a0); color: black; animation: riseUp 1s ease 0.2s both; }
  .step-3 { height: 35%; background: linear-gradient(180deg, #cd7f32, #8b4513); color: white; animation: riseUp 1s ease 0.1s both; }
  @keyframes riseUp { from { transform: translateY(100px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
  .medal { font-size: clamp(40px, 6vh, 70px); margin-bottom: 10px; animation: bounce 1s infinite; }
  @keyframes bounce { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
  .p-nick { font-size: clamp(16px, 2.2vh, 24px); font-weight: bold; word-break: break-word; padding: 0 10px; }
  .p-percent { font-size: clamp(14px, 1.8vh, 18px); margin-top: 5px; opacity: 0.9; font-weight: bold; }
  h2 { font-size: clamp(1.5em, 4vh, 3em); text-shadow: 3px 3px 6px rgba(0,0,0,0.8); flex-shrink: 0; }
  
  /* Таблица всех результатов */
  #allResults {
    display: none;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
  }
  .results-title {
    text-align: center;
    font-size: clamp(1.5em, 4vh, 2.5em);
    margin: 10px 0 15px;
    text-shadow: 3px 3px 6px rgba(0,0,0,0.8);
    flex-shrink: 0;
  }
  .results-list {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: space-around;
    min-height: 0;
    gap: 4px;
  }
  .result-row {
    display: flex;
    align-items: center;
    background: rgba(255,255,255,0.1);
    backdrop-filter: blur(5px);
    border-radius: 12px;
    padding: 8px 15px;
    flex: 1;
    min-height: 0;
    animation: slideIn 0.5s ease;
    box-shadow: 0 2px 10px rgba(0,0,0,0.3);
  }
  @keyframes slideIn {
    from { opacity: 0; transform: translateX(-30px); }
    to { opacity: 1; transform: translateX(0); }
  }
  .result-place {
    font-size: clamp(18px, 3vh, 32px);
    font-weight: bold;
    width: 70px;
    text-align: center;
    flex-shrink: 0;
  }
  .result-place.gold { color: #ffd700; text-shadow: 0 0 15px rgba(255,215,0,0.8); }
  .result-place.silver { color: #e0e0e0; text-shadow: 0 0 15px rgba(224,224,224,0.8); }
  .result-place.bronze { color: #cd7f32; text-shadow: 0 0 15px rgba(205,127,50,0.8); }
  .result-color {
    width: clamp(25px, 3vh, 40px);
    height: clamp(25px, 3vh, 40px);
    border-radius: 50%;
    margin-right: 15px;
    flex-shrink: 0;
    box-shadow: 0 2px 8px rgba(0,0,0,0.4);
  }
  .result-nick {
    font-size: clamp(14px, 2.2vh, 22px);
    font-weight: bold;
    flex: 1;
    text-shadow: 2px 2px 4px rgba(0,0,0,0.8);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .result-percent {
    font-size: clamp(14px, 2vh, 20px);
    font-weight: bold;
    margin-left: 15px;
    color: #ffd700;
    flex-shrink: 0;
  }
  .result-row.top-1 {
    background: linear-gradient(90deg, rgba(255,215,0,0.3), rgba(255,215,0,0.1));
    box-shadow: 0 0 25px rgba(255,215,0,0.6);
  }
  .result-row.top-2 {
    background: linear-gradient(90deg, rgba(192,192,192,0.3), rgba(192,192,192,0.1));
    box-shadow: 0 0 20px rgba(192,192,192,0.5);
  }
  .result-row.top-3 {
    background: linear-gradient(90deg, rgba(205,127,50,0.3), rgba(205,127,50,0.1));
    box-shadow: 0 0 15px rgba(205,127,50,0.5);
  }
</style>
</head>
<body>
  <div class="qr-overlay" id="qrOverlay"></div>
  <div id="viewerQR">
    <h2>📱 Присоединяйся к игре!</h2>
    <img id="viewerQRImg" src="" width="300" alt="QR">
    <p>Отсканируйте QR-код</p>
  </div>
  
  <h1>🏁 КРИЧИ-БЕГИ 🏁</h1>
  
  <div id="mainContent">
    <div id="waiting">⏳ Ожидание начала игры...</div>
    <div id="randomField"></div>
    <div id="track"><div class="finish-line"></div></div>
    
    <div id="podium">
      <h2>🏆 РЕЗУЛЬТАТЫ 🏆</h2>
      <div class="podium-container" id="podiumContainer"></div>
    </div>
    
    <div id="allResults">
      <h2 class="results-title">📊 ОБЩИЕ РЕЗУЛЬТАТЫ</h2>
      <div class="results-list" id="resultsList"></div>
    </div>
  </div>

  <script src="/socket.io/socket.io.js"></script>
  <script>
    const socket = io();
    const track = document.getElementById('track');
    const randomField = document.getElementById('randomField');
    const podium = document.getElementById('podium');
    const allResults = document.getElementById('allResults');
    const waiting = document.getElementById('waiting');
    const podiumContainer = document.getElementById('podiumContainer');
    const resultsList = document.getElementById('resultsList');
    let playerElements = {};
    let currentState = 'waiting';
    let currentPlayers = [];
    let currentFinishOrder = [];
    let showAll = false;

    const userUrl = window.location.origin + '/user';
    document.getElementById('viewerQRImg').src = 'https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=' + encodeURIComponent(userUrl);

    function hideAll() {
      waiting.style.display = 'none';
      randomField.style.display = 'none';
      track.style.display = 'none';
      podium.style.display = 'none';
      allResults.style.display = 'none';
    }

    function renderRandomField(players) {
      randomField.innerHTML = '';
      players.forEach(p => {
        const div = document.createElement('div');
        div.className = 'random-player';
        div.style.left = p.randomPos.left + '%';
        div.style.top = p.randomPos.top + '%';
        const direction = Math.random() > 0.5 ? 1 : -1;
        div.innerHTML = '<span style="display:inline-block;transform:scaleX(' + direction + ')">🏃</span><span class="name" style="background:linear-gradient(135deg,' + p.color[0] + ',' + p.color[1] + ');">' + p.nick + '</span>';
        randomField.appendChild(div);
      });
    }

    function renderTrack(players) {
      track.innerHTML = '<div class="finish-line"></div>';
      playerElements = {};
      
      players.forEach(p => {
        const div = document.createElement('div');
        div.className = 'player-bar';
        div.dataset.nick = p.nick;
        div.innerHTML = '<div class="nick">' + p.nick + '</div>' +
          '<div class="bar-bg"><div class="bar-fill" style="background:linear-gradient(90deg,' + p.color[0] + ',' + p.color[1] + ');width:' + p.progress + '%"><span class="runner">🏃</span></div></div>';
        track.appendChild(div);
        playerElements[p.nick] = div;
      });
      updateTopThree(players);
    }

    function updateTopThree(players) {
      const sorted = [...players].sort((a, b) => b.progress - a.progress);
      Object.values(playerElements).forEach(el => {
        el.classList.remove('top-1', 'top-2', 'top-3');
      });
      if (sorted[0]) playerElements[sorted[0].nick]?.classList.add('top-1');
      if (sorted[1]) playerElements[sorted[1].nick]?.classList.add('top-2');
      if (sorted[2]) playerElements[sorted[2].nick]?.classList.add('top-3');
    }

    function renderPodium(players, finishOrder) {
      const sorted = [...players].sort((a, b) => b.progress - a.progress);
      const top3 = [
        { nick: finishOrder[0] || sorted[0]?.nick || '-', cls: 'step-1', medal: '🥇', percent: 100 },
        { nick: sorted[1]?.nick || '-', cls: 'step-2', medal: '🥈', percent: Math.round(sorted[1]?.progress || 0) },
        { nick: sorted[2]?.nick || '-', cls: 'step-3', medal: '🥉', percent: Math.round(sorted[2]?.progress || 0) }
      ];
      podiumContainer.innerHTML = '';
      [top3[1], top3[0], top3[2]].forEach(p => {
        const step = document.createElement('div');
        step.className = 'step ' + p.cls;
        step.innerHTML = '<div class="medal">' + p.medal + '</div><div class="p-nick">' + p.nick + '</div><div class="p-percent">' + p.percent + '%</div>';
        podiumContainer.appendChild(step);
      });
    }

    function renderAllResults(players, finishOrder) {
      // Сортируем: сначала по порядку финиша (кто добежал), потом по прогрессу
      const sorted = [...players].sort((a, b) => {
        const aIdx = finishOrder.indexOf(a.nick);
        const bIdx = finishOrder.indexOf(b.nick);
        if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
        if (aIdx !== -1) return -1;
        if (bIdx !== -1) return 1;
        return b.progress - a.progress;
      });
      
      resultsList.innerHTML = '';
      sorted.forEach((p, idx) => {
        const row = document.createElement('div');
        row.className = 'result-row';
        if (idx === 0) row.classList.add('top-1');
        else if (idx === 1) row.classList.add('top-2');
        else if (idx === 2) row.classList.add('top-3');
        
        const placeClass = idx === 0 ? 'gold' : (idx === 1 ? 'silver' : (idx === 2 ? 'bronze' : ''));
        const placeIcon = idx === 0 ? '🥇' : (idx === 1 ? '🥈' : (idx === 2 ? '🥉' : (idx + 1)));
        
        row.innerHTML = 
          '<div class="result-place ' + placeClass + '">' + placeIcon + '</div>' +
          '<div class="result-color" style="background:linear-gradient(135deg,' + p.color[0] + ',' + p.color[1] + ');"></div>' +
          '<div class="result-nick">' + p.nick + '</div>' +
          '<div class="result-percent">' + Math.round(p.progress) + '%</div>';
        resultsList.appendChild(row);
      });
    }

    function showFinishedState() {
      if (showAll) {
        podium.style.display = 'none';
        allResults.style.display = 'flex';
        renderAllResults(currentPlayers, currentFinishOrder);
      } else {
        allResults.style.display = 'none';
        podium.style.display = 'flex';
        renderPodium(currentPlayers, currentFinishOrder);
      }
    }

    socket.on('gameState', (data) => {
      currentState = data.state;
      currentPlayers = data.players;
      currentFinishOrder = data.finishOrder || [];
      
      hideAll();
      
      if (data.state === 'waiting') {
        waiting.style.display = 'flex';
        randomField.style.display = 'block';
        renderRandomField(data.players);
      } else if (data.state === 'playing') {
        track.style.display = 'flex';
        renderTrack(data.players);
      } else if (data.state === 'finished') {
        showFinishedState();
      }
    });

    socket.on('playerUpdate', (player) => {
      if (currentState !== 'playing') return;
      const el = playerElements[player.nick];
      if (el) {
        const fill = el.querySelector('.bar-fill');
        fill.style.width = player.progress + '%';
        const idx = currentPlayers.findIndex(p => p.nick === player.nick);
        if (idx !== -1) currentPlayers[idx] = player;
        updateTopThree(currentPlayers);
      }
    });

    socket.on('resultsMode', (data) => {
      showAll = data.showAll;
      if (currentState === 'finished') {
        showFinishedState();
      }
    });

    socket.on('settingsUpdate', (settings) => {
      const qr = document.getElementById('viewerQR');
      const overlay = document.getElementById('qrOverlay');
      if (settings.showQR) {
        qr.classList.add('show');
        overlay.classList.add('show');
      } else {
        qr.classList.remove('show');
        overlay.classList.remove('show');
      }
      if (settings.bg) {
        document.body.style.background = 
          'linear-gradient(rgba(26, 26, 46, 0.85), rgba(22, 33, 62, 0.85)), url(' + settings.bg + ') center/cover fixed';
      } else {
        document.body.style.background = 
          'linear-gradient(rgba(26, 26, 46, 0.85), rgba(22, 33, 62, 0.85)), url("https://images.unsplash.com/photo-1552674605-db6ffd4facb5?w=1920&q=80") center/cover fixed';
      }
    });
  </script>
</body>
</html>`;

const userHTML = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Кричи-Беги</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { 
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; 
    background: linear-gradient(135deg, #2c3e50 0%, #4a6572 100%); 
    color: white; min-height: 100vh;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    padding: 20px;
  }
  .screen { display: none; width: 100%; max-width: 500px; text-align: center; }
  .screen.active { display: flex; flex-direction: column; align-items: center; }
  h1 { font-size: 2.2em; margin-bottom: 25px; text-shadow: 2px 2px 4px rgba(0,0,0,0.3); }
  input { padding: 18px; font-size: 20px; width: 100%; max-width: 350px; border-radius: 12px; border: none; margin-bottom: 20px; text-align: center; box-shadow: 0 4px 15px rgba(0,0,0,0.2); }
  input:focus { outline: 3px solid #ffd700; }
  button { padding: 16px 35px; font-size: 18px; background: linear-gradient(135deg, #e74c3c, #c0392b); color: white; border: none; border-radius: 12px; cursor: pointer; font-weight: bold; box-shadow: 0 6px 20px rgba(0,0,0,0.3); }
  #error { color: #ff6b6b; min-height: 25px; margin-top: 15px; font-weight: bold; background: rgba(255,107,107,0.2); padding: 10px 20px; border-radius: 10px; display: none; max-width: 350px; }
  #error.show { display: block; animation: shake 0.5s; }
  @keyframes shake { 0%, 100% { transform: translateX(0); } 25% { transform: translateX(-10px); } 75% { transform: translateX(10px); } }
  #myNick { font-size: 2.2em; margin-bottom: 15px; }
  .mic-icon { font-size: 80px; margin: 15px 0; animation: bounce 1s infinite; }
  @keyframes bounce { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-15px); } }
  .instruction { font-size: 1.4em; margin: 20px 0; line-height: 1.5; }
  #meter { width: 100%; max-width: 350px; height: 40px; background: rgba(255,255,255,0.1); margin: 25px auto; border-radius: 20px; overflow: hidden; }
  #meter-fill { height: 100%; width: 0%; background: linear-gradient(90deg, #2ecc71, #27ae60); transition: width 0.1s linear; border-radius: 20px; }
  #status { font-size: 18px; margin-top: 20px; color: #bdc3c7; font-weight: bold; }
  .progress-info { background: rgba(255,255,255,0.1); padding: 20px; border-radius: 15px; margin-top: 25px; width: 100%; max-width: 350px; }
  .progress-bar { width: 100%; height: 25px; background: rgba(255,255,255,0.1); border-radius: 12px; overflow: hidden; margin-top: 10px; }
  .progress-fill { height: 100%; background: linear-gradient(90deg, #ffd700, #ffaa00); width: 0%; transition: width 0.3s; border-radius: 12px; }
</style>
</head>
<body>
  <div id="loginScreen" class="screen active">
    <h1>🎤 Введи свой НИК</h1>
    <input type="text" id="nickInput" placeholder="Твой уникальный ник" maxlength="15">
    <button onclick="register()">ВОЙТИ В ИГРУ</button>
    <p id="error"></p>
  </div>

  <div id="gameScreen" class="screen">
    <h1 id="myNick"></h1>
    <div class="mic-icon">🎤</div>
    <p class="instruction">КРИЧИ В ТЕЛЕФОН,<br>ЧТОБЫ БЕЖАТЬ!</p>
    <div id="meter"><div id="meter-fill"></div></div>
    <p id="status">⏳ Ожидание старта...</p>
    <div class="progress-info">
      <h3>Твой прогресс:</h3>
      <div class="progress-bar"><div class="progress-fill" id="progressFill"></div></div>
      <p id="progressText" style="margin-top: 10px; font-size: 1.2em;">0%</p>
    </div>
  </div>

  <script src="/socket.io/socket.io.js"></script>
  <script>
    const socket = io();
    let myNick = null;

    function register() {
      const nick = document.getElementById('nickInput').value.trim();
      if (!nick) { showError('Введите ник!'); return; }
      
      socket.emit('register', nick, (res) => {
        if (res.success) {
          myNick = nick;
          document.getElementById('loginScreen').classList.remove('active');
          document.getElementById('gameScreen').classList.add('active');
          document.getElementById('myNick').innerText = '🏃 ' + nick;
          startMic();
        } else {
          showError('❌ ' + res.message);
        }
      });
    }

    function showError(msg) {
      const error = document.getElementById('error');
      error.textContent = msg;
      error.classList.add('show');
      setTimeout(() => error.classList.remove('show'), 3000);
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
        
        let lastSend = 0;
        function loop() {
          analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < bufferLength; i++) sum += dataArray[i];
          const avg = sum / bufferLength;
          
          const meterFill = document.getElementById('meter-fill');
          meterFill.style.width = (avg / 255 * 100) + '%';
          if (avg > 100) meterFill.style.background = 'linear-gradient(90deg, #e74c3c, #c0392b)';
          else if (avg > 50) meterFill.style.background = 'linear-gradient(90deg, #f1c40f, #f39c12)';
          else meterFill.style.background = 'linear-gradient(90deg, #2ecc71, #27ae60)';
          
          const now = Date.now();
          if (now - lastSend > 200) {
            socket.emit('volume', { volume: avg });
            lastSend = now;
          }
          requestAnimationFrame(loop);
        }
        loop();
      }).catch(() => {
        document.getElementById('status').innerText = '❌ Разрешите доступ к микрофону!';
      });
    }

    socket.on('gameState', (data) => {
      if (data.state === 'playing') {
        document.getElementById('status').innerText = '🏁 СТАРТ! КРИЧИ! 🏁';
      } else if (data.state === 'finished') {
        const me = data.players.find(p => p.nick === myNick);
        if (me) {
          document.getElementById('status').innerText = '🏁 Финиш! Ты преодолел: ' + Math.round(me.progress) + '%';
        }
      } else if (data.state === 'waiting') {
        document.getElementById('status').innerText = '⏳ Ожидание старта...';
        document.getElementById('progressFill').style.width = '0%';
        document.getElementById('progressText').innerText = '0%';
      }
    });

    socket.on('playerUpdate', (player) => {
      if (player.nick === myNick) {
        document.getElementById('progressFill').style.width = player.progress + '%';
        document.getElementById('progressText').innerText = Math.round(player.progress) + '%';
      }
    });

    document.getElementById('nickInput').addEventListener('keypress', (e) => {
      if (e.key === 'Enter') register();
    });
  </script>
</body>
</html>`;

app.get('/', (req, res) => res.send(operatorHTML));
app.get('/viewer', (req, res) => res.send(viewerHTML));
app.get('/user', (req, res) => res.send(userHTML));

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('\n🚀 Сервер запущен на порту ' + PORT);
  console.log('📱 Локальные адреса:');
  console.log('   Оператор: http://localhost:' + PORT + '/');
  console.log('   Зрители:  http://localhost:' + PORT + '/viewer');
  console.log('   Игроки:   http://localhost:' + PORT + '/user\n');
});