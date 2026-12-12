package fr.pokertraining.app;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Vérifie si le serveur de poker répond (GET /api/health) et normalise l'adresse saisie. */
final class ServerCheck {
    private ServerCheck() {}

    /** « 192.168.1.50:3000 » devient « http://192.168.1.50:3000 ». Renvoie null si l'adresse est invalide. */
    static String normalize(String raw) {
        if (raw == null) return null;
        String s = raw.trim();
        if (s.isEmpty()) return null;
        for (int i = 0; i < s.length(); i++) if (Character.isWhitespace(s.charAt(i))) return null;
        if (!s.contains("://")) s = "http://" + s;
        try {
            URL u = new URL(s);
            String p = u.getProtocol();
            if (!p.equals("http") && !p.equals("https")) return null;
            if (u.getHost() == null || u.getHost().isEmpty()) return null;
            while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
            return s;
        } catch (Exception e) {
            return null;
        }
    }

    /** true si le site répond et se présente bien comme le serveur de poker. */
    static boolean isUp(String base) {
        return isUp(base, 4000);
    }

    static boolean isUp(String base, int timeoutMs) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + "/api/health").openConnection();
            c.setConnectTimeout(timeoutMs);
            c.setReadTimeout(timeoutMs);
            c.setRequestMethod("GET");
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            if (c.getResponseCode() != 200) return false;
            try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = r.readLine()) != null && sb.length() < 2000) sb.append(line);
                return sb.toString().contains("\"ok\":true");
            }
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
