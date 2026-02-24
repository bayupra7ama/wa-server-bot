import express from "express";
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion // <-- TAMBAHAN KUNCI: Untuk ambil versi WA terbaru
} from "@whiskeysockets/baileys";
import Pino from "pino";
import qrcode from "qrcode-terminal";
import fs from "fs";

const app = express();
app.use(express.json());

let sock;

async function startWA() {
  const { state, saveCreds } = await useMultiFileAuthState("auth");
  
  // 1. AMBIL VERSI WHATSAPP TERBARU DARI SERVER
  const { version, isLatest } = await fetchLatestBaileysVersion();
  console.log(`📡 Menggunakan WhatsApp Web v${version.join('.')} (Versi Terbaru: ${isLatest})`);

  // 2. MASUKKAN VERSI TERSEBUT KE DALAM SOCKET
  sock = makeWASocket({
    version, // <-- INI YANG AKAN MENCEGAH ERROR 405
    auth: state,
    logger: Pino({ level: "silent" }),
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log("\n🔑 SCAN QR INI DI WHATSAPP HP BOT ANDA:\n");
      qrcode.generate(qr, { small: true });
    }

    if (connection === "close") {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      console.log(`⚠️ Koneksi terputus (Status Code: ${statusCode})`);

      if (statusCode === DisconnectReason.loggedOut) {
        console.log("❌ Sesi WA Logout. Menghapus sesi lama...");
        if (fs.existsSync("./auth")) {
            fs.rmSync("./auth", { recursive: true, force: true });
        }
        console.log("🔄 Memulai ulang server untuk mengambil QR baru...");
        setTimeout(startWA, 2000); 
      } else {
        // Jangan hapus folder auth kalau cuma error koneksi biasa/405 sementara
        console.log("🔄 Mencoba reconnect dalam 3 detik...");
        setTimeout(startWA, 3000);
      }
    }

    if (connection === "open") {
      console.log("✅ WhatsApp CONNECTED DAN SIAP MENGIRIM PESAN!");
    }
  });
}

// Jalankan WhatsApp
await startWA();

app.post("/send-otp", async (req, res) => {
  const { phone, message } = req.body;

  if (!phone || !message) {
    return res.status(400).json({ success: false, message: "Data tidak lengkap" });
  }

  if (!sock || !sock.user || !sock.user.id) {
    console.log("❌ Gagal kirim: Bot WA belum siap.");
    return res.status(500).json({ success: false, message: "Server WA belum siap." });
  }

  let cleanPhone = phone.toString().replace(/[^0-9]/g, '');
  if (cleanPhone.startsWith('0')) {
    cleanPhone = '62' + cleanPhone.substring(1);
  }

  const jid = cleanPhone + "@s.whatsapp.net";

  try {
    const [result] = await sock.onWhatsApp(jid);
    if (!result || !result.exists) {
      console.log(`❌ Nomor ${cleanPhone} tidak terdaftar di WhatsApp.`);
      return res.status(400).json({ success: false, message: "Nomor tidak terdaftar di WA." });
    }

    await sock.sendMessage(jid, { text: message });
    console.log(`✅ Pesan OTP terkirim ke: ${cleanPhone}`);
    res.json({ success: true, message: "Pesan dikirim" });

  } catch (error) {
    console.error("❌ Gagal mengirim WA:", error.message || error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.listen(3001, () => {
  console.log("🚀 WA Server running at http://localhost:3001");
});