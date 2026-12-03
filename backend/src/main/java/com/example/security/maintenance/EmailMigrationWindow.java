package com.example.security.maintenance;

import com.example.security.crypto.FieldCryptoService;
import com.mongodb.client.MongoClients;
import com.mongodb.client.MongoDatabase;
import com.mongodb.client.model.IndexOptions;
import org.bson.Document;

import javax.swing.*;
import java.awt.GridLayout;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;

/** Standalone operator tool; does not start Spring or the web application. */
public final class EmailMigrationWindow {
    public static void main(String[] args) {
        SwingUtilities.invokeLater(EmailMigrationWindow::show);
    }

    private static void show() {
        var frame = new JFrame("Offline MongoDB email migration");
        var panel = new JPanel(new GridLayout(0, 2, 8, 8));
        var uri = new JPasswordField(36);
        var database = new JTextField(24);
        var passphrase = new JPasswordField(36);
        var salt = new JPasswordField(36);
        var status = new JLabel("No database changes made.");
        var dryRun = new JButton("Dry run");
        var apply = new JButton("Migrate");
        panel.add(new JLabel("MongoDB URI")); panel.add(uri);
        panel.add(new JLabel("Database name")); panel.add(database);
        panel.add(new JLabel("Existing encryption passphrase")); panel.add(passphrase);
        panel.add(new JLabel("Existing master salt (Base64)")); panel.add(salt);
        panel.add(dryRun); panel.add(apply);
        panel.add(status);
        for (var button : List.of(dryRun, apply)) button.addActionListener(event -> {
            boolean write = button == apply;
            String db = database.getText().trim();
            if (db.isEmpty()) { status.setText("Enter the database name first."); return; }
            if (write && !db.equals(JOptionPane.showInputDialog(frame,
                    "Stop all app nodes and back up first. Type the database name to confirm:"))) return;
            var connection = uri.getPassword();
            var password = passphrase.getPassword();
            var masterSalt = salt.getPassword();
            dryRun.setEnabled(false); apply.setEnabled(false);
            status.setText("Working…");
            new SwingWorker<Long, Void>() {
                protected Long doInBackground() {
                    try (var client = MongoClients.create(new String(connection))) {
                        var crypto = FieldCryptoService.forPassphrase(new String(password), new String(masterSalt));
                        return migrate(client.getDatabase(db), crypto, write);
                    } finally {
                        for (char[] secret : List.of(connection, password, masterSalt)) Arrays.fill(secret, '\0');
                    }
                }
                protected void done() {
                    try { status.setText((write ? "Migrated: " : "Would migrate: ") + get() + " documents."); }
                    catch (Exception e) {
                        var cause = e.getCause();
                        status.setText(cause instanceof InvalidData ? cause.getMessage()
                                : "Failed. Check connection, permissions, indexes and encryption settings.");
                    } finally { dryRun.setEnabled(true); apply.setEnabled(true); }
                }
            }.execute();
        });
        frame.setDefaultCloseOperation(WindowConstants.EXIT_ON_CLOSE);
        frame.add(panel);
        frame.pack();
        frame.setVisible(true);
    }

    static long migrate(MongoDatabase db, FieldCryptoService crypto, boolean write) {
        if (!db.listCollectionNames().into(new java.util.ArrayList<>()).contains("users"))
            throw new InvalidData("No users collection in the selected database.");
        checkExistingKey(db, crypto, "users", "displayNameEncrypted");
        checkExistingKey(db, crypto, "users", "telephoneEncrypted");
        checkExistingKey(db, crypto, "offices", "addressEncrypted");
        long count = scan(db, crypto, false);
        if (!write) return count;
        db.getCollection("users").createIndex(new Document("emailLookupHash", 1),
                new IndexOptions().name("emailLookupHash").unique(true).sparse(true));
        long migrated = scan(db, crypto, true);
        if (scan(db, crypto, false) != 0) throw new InvalidData("Plaintext remains. Keep the app stopped.");
        return migrated;
    }

    private static void checkExistingKey(MongoDatabase db, FieldCryptoService crypto, String collection, String field) {
        var sample = db.getCollection(collection).find(
                new Document(field, new Document("$regex", "^enc:v1:")))
                .projection(new Document(field, 1)).first();
        if (sample != null) crypto.decryptNullable(sample.getString(field));
    }

    private static long scan(MongoDatabase db, FieldCryptoService crypto, boolean write) {
        var hashes = new HashSet<String>();
        long count = 0;
        for (String collection : List.of("users", "offices")) {
            var documents = db.getCollection(collection);
            boolean users = collection.equals("users");
            var projection = new Document("email", 1).append("emailEncrypted", 1)
                    .append("pendingEmail", 1).append("pendingEmailEncrypted", 1).append("emailLookupHash", 1);
            try (var cursor = documents.find().projection(projection).iterator()) {
                while (cursor.hasNext()) {
                    var existing = cursor.next();
                    var set = new Document();
                    var unset = new Document();
                    for (String field : users ? List.of("email", "pendingEmail") : List.of("email")) {
                        String encryptedField = field + "Encrypted";
                        String ciphertext = existing.getString(encryptedField);
                        String encryptedAddress = crypto.decryptEmail(ciphertext);
                        String raw = existing.getString(field);
                        String normalized = raw == null || raw.isBlank() ? null :
                                raw.trim().toLowerCase(java.util.Locale.ROOT);
                        if (normalized != null && encryptedAddress != null && !normalized.equals(encryptedAddress))
                            throw new InvalidData("Conflicting plaintext and encrypted email. No overwrite attempted.");
                        if (existing.containsKey(field)) {
                            unset.put(field, "");
                            if (normalized != null && ciphertext == null) {
                                String encrypted = crypto.encryptEmail(normalized);
                                if (!normalized.equals(crypto.decryptEmail(encrypted)))
                                    throw new InvalidData("Email encryption round-trip failed.");
                                set.put(encryptedField, encrypted);
                            }
                        }
                        if (users && field.equals("email")) {
                            String hash = crypto.emailLookup(normalized != null ? normalized : encryptedAddress);
                            String storedHash = existing.getString("emailLookupHash");
                            if (storedHash != null && !Objects.equals(storedHash, hash))
                                throw new InvalidData("Existing email lookup does not match the encrypted address.");
                            if (hash != null && !hashes.add(hash))
                                throw new InvalidData("Duplicate normalised user emails. Resolve duplicates first.");
                            if (hash != null && storedHash == null) set.put("emailLookupHash", hash);
                        }
                    }
                    var update = new Document();
                    if (!set.isEmpty()) update.put("$set", set);
                    if (!unset.isEmpty()) update.put("$unset", unset);
                    if (!update.isEmpty()) {
                        count++;
                        if (write) {
                            var filter = new Document("_id", existing.get("_id"));
                            projection.keySet().forEach(key -> filter.put(key, existing.containsKey(key)
                                    ? existing.get(key) : new Document("$exists", false)));
                            if (documents.updateOne(filter, update).getMatchedCount() != 1)
                                throw new InvalidData("A record changed during migration. Keep all app nodes stopped.");
                        }
                    }
                }
            }
        }
        return count;
    }

    private static final class InvalidData extends IllegalStateException {
        InvalidData(String message) { super(message); }
    }
}
