package fr.pokertraining.app;

import android.content.Intent;
import android.net.Uri;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Envoi du commentaire « quelqu'un souhaite jouer » vers la boîte e-mail du propriétaire.
 *
 *  1) Si un service de formulaire est configuré (feedbackEndpoint dans gradle.properties), le message part tout seul.
 *  2) Sinon (ou en cas d'échec) on ouvre l'application e-mail du téléphone avec le message déjà prêt.
 */
final class FeedbackSender {
    private FeedbackSender() {}

    static String email() { return BuildConfig.FEEDBACK_EMAIL; }

    static boolean hasEndpoint() { return BuildConfig.FEEDBACK_ENDPOINT.startsWith("https://"); }

    static String buildBody(String intro, String who, String comment, String server) {
        String date = new SimpleDateFormat("dd/MM/yyyy HH:mm", Locale.FRANCE).format(new Date());
        StringBuilder sb = new StringBuilder();
        sb.append(intro).append("\n\n");
        sb.append("Pseudo / contact : ").append(who.trim().isEmpty() ? "(non renseigné)" : who).append('\n');
        sb.append("Commentaire :\n").append(comment).append("\n\n");
        sb.append("— Envoyé depuis l'application Android Poker Training le ").append(date).append('\n');
        if (server != null && !server.trim().isEmpty()) sb.append("— Serveur testé : ").append(server).append(" (injoignable)\n");
        return sb.toString();
    }

    /** Intent « nouveau message » prérempli (destinataire, objet, corps). */
    static Intent mailIntent(String subject, String body) {
        Intent i = new Intent(Intent.ACTION_SENDTO);
        i.setData(Uri.parse("mailto:"));
        i.putExtra(Intent.EXTRA_EMAIL, new String[] {email()});
        i.putExtra(Intent.EXTRA_SUBJECT, subject);
        i.putExtra(Intent.EXTRA_TEXT, body);
        return i;
    }

    /** Envoi automatique via un service de formulaire (JSON, compatible Web3Forms / Formspree). Hors thread principal ! */
    static boolean postToEndpoint(String subject, String body, String who) {
        if (!hasEndpoint()) return false;
        HttpURLConnection c = null;
        try {
            JSONObject json = new JSONObject();
            if (!BuildConfig.FEEDBACK_ACCESS_KEY.trim().isEmpty()) json.put("access_key", BuildConfig.FEEDBACK_ACCESS_KEY);
            json.put("subject", subject);
            json.put("name", who.trim().isEmpty() ? "Visiteur" : who);
            if (who.contains("@")) json.put("email", who.trim());
            json.put("message", body);
            json.put("from_name", "Poker Training (Android)");

            c = (HttpURLConnection) new URL(BuildConfig.FEEDBACK_ENDPOINT).openConnection();
            c.setRequestMethod("POST");
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            c.setRequestProperty("Accept", "application/json");
            try (OutputStream os = c.getOutputStream()) {
                os.write(json.toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = c.getResponseCode();
            return code >= 200 && code < 300;
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
