use std::collections::HashSet;

use lopdf::{dictionary, Document, Object, ObjectId, StringFormat};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::save_doc;

/// PDF Standard Security Handler revision used by `encrypt_pdf`.
/// Honest disclosure: V=2 / R=3 implements legacy RC4-128 (ISO 32000-1 §7.6.3),
/// chosen for broad compatibility with `lopdf` 0.34 decryption and PDF viewers without AES-256.
pub const ENCRYPTION_SCHEME_DESC: &str = "Standard Security Handler V=2, R=3 (RC4-128)";

const PAD_BYTES: [u8; 32] = [
    0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08,
    0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A,
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityOptions {
    pub user_password: Option<String>,
    pub owner_password: Option<String>,
    pub allow_print: bool,
    pub allow_copy: bool,
    pub allow_modify: bool,
    pub allow_annotate: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SanitizeOptions {
    pub strip_info: bool,
    pub strip_xmp: bool,
    pub strip_annotations: bool,
    pub strip_javascript: bool,
    pub strip_actions: bool,
}

impl Default for SanitizeOptions {
    fn default() -> Self {
        Self {
            strip_info: true,
            strip_xmp: true,
            strip_annotations: false,
            strip_javascript: true,
            strip_actions: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SanitizeReport {
    pub removed_info: bool,
    pub removed_xmp_streams: usize,
    pub removed_annotations: usize,
    pub removed_actions: usize,
    pub removed_javascript: usize,
    pub objects_pruned: usize,
}

/// Encrypt a PDF using PDF Standard Security Handler V=2, R=3 (RC4 128-bit) with the requested
/// user/owner passwords and permission flags.
pub fn encrypt_pdf(bytes: &[u8], options: &SecurityOptions) -> Result<Vec<u8>, String> {
    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    if doc.is_encrypted() {
        return Err("PDF is already encrypted; decrypt it first".to_string());
    }

    let user_pw = options.user_password.as_deref().unwrap_or("").as_bytes();
    let owner_pw = match options.owner_password.as_deref() {
        Some(pw) if !pw.is_empty() => pw.as_bytes(),
        _ => user_pw,
    };

    // Ensure a 16-byte /ID array exists in trailer
    let file_id_0 = ensure_file_id(&mut doc);

    // Ensure /Info (if present directly in trailer) is indirect so it is encrypted cleanly
    if let Ok(Object::Dictionary(info_dict)) = doc.trailer.get(b"Info").cloned() {
        let info_id = doc.add_object(Object::Dictionary(info_dict));
        doc.trailer.set("Info", Object::Reference(info_id));
    }

    let perms_u32 = build_permission_flags(options);
    let perms_i64 = perms_u32 as i32 as i64;

    let o_entry = compute_owner_entry_r3(owner_pw, user_pw);
    let key = compute_file_key_r3(user_pw, &o_entry, perms_u32, &file_id_0);
    let u_entry = compute_user_entry_r3(&key, &file_id_0);

    // Encrypt every string and stream inside indirect objects (except /Encrypt which is added after)
    let obj_ids: Vec<ObjectId> = doc.objects.keys().copied().collect();
    for obj_id in obj_ids {
        let obj_key = derive_object_key(&key, obj_id);
        if let Some(obj) = doc.objects.get_mut(&obj_id) {
            encrypt_object_recursive(obj, &obj_key);
        }
    }

    // Add Standard Security Handler V=2, R=3 /Encrypt dictionary
    let encrypt_id = doc.add_object(dictionary! {
        "Filter" => "Standard",
        "V" => 2_i64,
        "R" => 3_i64,
        "Length" => 128_i64,
        "P" => perms_i64,
        "O" => Object::String(o_entry, StringFormat::Hexadecimal),
        "U" => Object::String(u_entry, StringFormat::Hexadecimal),
    });
    doc.trailer.set("Encrypt", Object::Reference(encrypt_id));

    // Ensure header version supports 128-bit RC4 (PDF >= 1.4)
    if doc.version.as_str() < "1.4" {
        doc.version = "1.4".to_string();
    }

    save_doc(&mut doc)
}

/// Decrypt an RC4-40 or RC4-128 (V=1/2, R=2/3) encrypted PDF using either the user or owner password.
pub fn decrypt_pdf(bytes: &[u8], password: &str) -> Result<Vec<u8>, String> {
    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    if !doc.is_encrypted() {
        return save_doc(&mut doc);
    }

    let encrypt_obj_id = doc
        .trailer
        .get(b"Encrypt")
        .and_then(Object::as_reference)
        .ok();

    // 1. Try password directly as the user password via lopdf::Document::decrypt
    let mut user_attempt = doc.clone();
    if user_attempt.decrypt(password.as_bytes()).is_ok() {
        strip_encrypt_marker(&mut user_attempt, encrypt_obj_id);
        return save_doc(&mut user_attempt);
    }

    // 2. Fallback: recover padded user password assuming caller provided the owner password
    if let Some(recovered_user_pw) = recover_user_password_from_owner(&doc, password.as_bytes()) {
        if doc.decrypt(&recovered_user_pw).is_ok() {
            strip_encrypt_marker(&mut doc, encrypt_obj_id);
            return save_doc(&mut doc);
        }
    }

    Err("incorrect password or unsupported encryption scheme (supports V=1/2, R=2/3 RC4)".to_string())
}

/// Strip sensitive metadata, XMP streams, launch/open/additional actions, and JavaScript from a PDF.
/// Preserves annotations by default; use `sanitize_pdf_with_options` to also strip `/Annots`.
pub fn sanitize_pdf(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let (out, _report) = sanitize_pdf_with_options(bytes, &SanitizeOptions::default())?;
    Ok(out)
}

/// Sanitize a PDF according to explicit `SanitizeOptions`, returning the cleaned PDF and a detailed report.
pub fn sanitize_pdf_with_options(
    bytes: &[u8],
    options: &SanitizeOptions,
) -> Result<(Vec<u8>, SanitizeReport), String> {
    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let mut report = SanitizeReport::default();

    // 1. Strip /Info dictionary
    if options.strip_info {
        if let Ok(info_ref) = doc.trailer.get(b"Info").cloned() {
            report.removed_info = true;
            doc.trailer.remove(b"Info");
            if let Ok(info_id) = info_ref.as_reference() {
                doc.objects.remove(&info_id);
            }
        }
    }

    // 2. Strip catalog /Metadata, /OpenAction, /AA, and /Names/JavaScript
    let catalog_id = doc
        .trailer
        .get(b"Root")
        .and_then(Object::as_reference)
        .ok();
    if let Some(cat_id) = catalog_id {
        let mut xmp_ids = Vec::new();
        let mut js_ids = Vec::new();
        let names_id = doc
            .get_dictionary(cat_id)
            .ok()
            .and_then(|cat| cat.get(b"Names").ok())
            .and_then(|o| o.as_reference().ok());

        if let Ok(cat) = doc.get_dictionary_mut(cat_id) {
            if options.strip_xmp && cat.has(b"Metadata") {
                if let Ok(id) = cat.get(b"Metadata").and_then(Object::as_reference) {
                    xmp_ids.push(id);
                }
                cat.remove(b"Metadata");
                report.removed_xmp_streams += 1;
            }
            if options.strip_actions {
                if cat.remove(b"OpenAction").is_some() {
                    report.removed_actions += 1;
                }
                if cat.remove(b"AA").is_some() {
                    report.removed_actions += 1;
                }
            }
            if options.strip_javascript {
                if let Ok(Object::Dictionary(names_dict)) = cat.get_mut(b"Names") {
                    if let Some(removed_js) = names_dict.remove(b"JavaScript") {
                        if let Ok(id) = removed_js.as_reference() {
                            js_ids.push(id);
                        }
                        report.removed_javascript += 1;
                    }
                }
            }
        }

        if options.strip_javascript {
            if let Some(nid) = names_id {
                if let Ok(names_dict) = doc.get_dictionary_mut(nid) {
                    if let Some(removed_js) = names_dict.remove(b"JavaScript") {
                        if let Ok(id) = removed_js.as_reference() {
                            js_ids.push(id);
                        }
                        report.removed_javascript += 1;
                    }
                }
            }
        }

        for id in xmp_ids {
            doc.objects.remove(&id);
        }
        for id in js_ids {
            doc.objects.remove(&id);
        }
    }

    // 3. Scan all objects for XMP metadata streams, /AA, /JS, and optional page /Annots
    let mut xmp_stream_ids = HashSet::new();
    let obj_ids: Vec<ObjectId> = doc.objects.keys().copied().collect();
    for obj_id in obj_ids {
        let Some(obj) = doc.objects.get_mut(&obj_id) else {
            continue;
        };
        match obj {
            Object::Stream(stream) => {
                if options.strip_xmp {
                    let is_meta = stream
                        .dict
                        .get(b"Type")
                        .ok()
                        .and_then(|o| o.as_name().ok())
                        .map(|n| n == b"Metadata")
                        .unwrap_or(false);
                    if is_meta {
                        xmp_stream_ids.insert(obj_id);
                    }
                }
            }
            Object::Dictionary(dict) => {
                if options.strip_xmp && dict.remove(b"Metadata").is_some() {
                    report.removed_xmp_streams += 1;
                }
                if options.strip_actions && dict.remove(b"AA").is_some() {
                    report.removed_actions += 1;
                }
                if options.strip_javascript {
                    let is_js_action = dict
                        .get(b"S")
                        .ok()
                        .and_then(|o| o.as_name().ok())
                        .map(|n| n == b"JavaScript")
                        .unwrap_or(false);
                    if is_js_action {
                        dict.remove(b"JS");
                        dict.remove(b"S");
                        report.removed_javascript += 1;
                    } else if dict.remove(b"JS").is_some() {
                        report.removed_javascript += 1;
                    }
                }
                if options.strip_annotations {
                    let is_page = dict
                        .get(b"Type")
                        .ok()
                        .and_then(|o| o.as_name().ok())
                        .map(|n| n == b"Page")
                        .unwrap_or(false);
                    if is_page {
                        if let Some(annots) = dict.remove(b"Annots") {
                            let count = match annots {
                                Object::Array(a) => a.len(),
                                _ => 1,
                            };
                            report.removed_annotations += count;
                        }
                    }
                }
            }
            _ => {}
        }
    }

    for id in xmp_stream_ids {
        doc.objects.remove(&id);
        report.removed_xmp_streams += 1;
    }

    // Remove dangling /Metadata references across remaining objects
    if options.strip_xmp {
        for obj in doc.objects.values_mut() {
            if let Object::Dictionary(dict) = obj {
                dict.remove(b"Metadata");
            } else if let Object::Stream(s) = obj {
                s.dict.remove(b"Metadata");
            }
        }
    }

    let pruned = doc.prune_objects();
    report.objects_pruned = pruned.len();

    let out = save_doc(&mut doc)?;
    Ok((out, report))
}

/* ------------------------------------------------------------------ */
/* PDF Standard Security Handler V=2, R=3 (RC4-128) Helpers           */
/* ------------------------------------------------------------------ */

fn build_permission_flags(opts: &SecurityOptions) -> u32 {
    // ISO 32000-1 Table 22: bits 1-2 must be 0, bits 7-8 and 13-32 should be 1
    let mut p: u32 = 0xFFFF_F0C0;
    if opts.allow_print {
        p |= 1 << 2; // bit 3: print
        p |= 1 << 11; // bit 12: high-quality print
    }
    if opts.allow_modify {
        p |= 1 << 3; // bit 4: modify contents
        p |= 1 << 10; // bit 11: assemble document
    }
    if opts.allow_copy {
        p |= 1 << 4; // bit 5: copy/extract
        p |= 1 << 9; // bit 10: accessibility extract
    }
    if opts.allow_annotate {
        p |= 1 << 5; // bit 6: annotations & form fields
        p |= 1 << 8; // bit 9: fill form fields
    } else if opts.allow_modify {
        p |= 1 << 8;
    }
    p
}

fn pad_password(pw: &[u8]) -> [u8; 32] {
    let mut out = [0u8; 32];
    let len = pw.len().min(32);
    out[..len].copy_from_slice(&pw[..len]);
    out[len..].copy_from_slice(&PAD_BYTES[..32 - len]);
    out
}

fn ensure_file_id(doc: &mut Document) -> Vec<u8> {
    if let Ok(Object::Array(arr)) = doc.trailer.get(b"ID") {
        if let Some(Object::String(id0, _)) = arr.first() {
            if !id0.is_empty() {
                return id0.clone();
            }
        }
    }
    let id_bytes = Uuid::new_v4().into_bytes().to_vec();
    doc.trailer.set(
        "ID",
        Object::Array(vec![
            Object::String(id_bytes.clone(), StringFormat::Hexadecimal),
            Object::String(id_bytes.clone(), StringFormat::Hexadecimal),
        ]),
    );
    id_bytes
}

fn compute_owner_entry_r3(owner_pw: &[u8], user_pw: &[u8]) -> Vec<u8> {
    let owner_padded = pad_password(owner_pw);
    let mut digest = md5(&owner_padded);
    for _ in 0..50 {
        digest = md5(&digest);
    }
    let owner_key = &digest[..16];

    let user_padded = pad_password(user_pw);
    let mut data = rc4_apply(owner_key, &user_padded);
    let mut temp_key = [0u8; 16];
    for i in 1u8..=19 {
        for j in 0..16 {
            temp_key[j] = owner_key[j] ^ i;
        }
        data = rc4_apply(&temp_key, &data);
    }
    data
}

fn compute_file_key_r3(user_pw: &[u8], o_entry: &[u8], perms: u32, file_id_0: &[u8]) -> [u8; 16] {
    let user_padded = pad_password(user_pw);
    let mut buf = Vec::with_capacity(32 + o_entry.len() + 4 + file_id_0.len());
    buf.extend_from_slice(&user_padded);
    buf.extend_from_slice(o_entry);
    buf.extend_from_slice(&perms.to_le_bytes());
    buf.extend_from_slice(file_id_0);

    let mut digest = md5(&buf);
    for _ in 0..50 {
        digest = md5(&digest[..16]);
    }
    digest
}

fn compute_user_entry_r3(key: &[u8; 16], file_id_0: &[u8]) -> Vec<u8> {
    let mut buf = Vec::with_capacity(32 + file_id_0.len());
    buf.extend_from_slice(&PAD_BYTES);
    buf.extend_from_slice(file_id_0);
    let hash = md5(&buf);

    let mut data = rc4_apply(key, &hash);
    let mut temp_key = [0u8; 16];
    for i in 1u8..=19 {
        for j in 0..16 {
            temp_key[j] = key[j] ^ i;
        }
        data = rc4_apply(&temp_key, &data);
    }
    data.extend_from_slice(&PAD_BYTES[..16]);
    data
}

fn derive_object_key(file_key: &[u8; 16], obj_id: ObjectId) -> Vec<u8> {
    let mut buf = Vec::with_capacity(21);
    buf.extend_from_slice(file_key);
    buf.extend_from_slice(&obj_id.0.to_le_bytes()[..3]);
    buf.extend_from_slice(&obj_id.1.to_le_bytes()[..2]);
    let digest = md5(&buf);
    digest[..16].to_vec()
}

fn encrypt_object_recursive(obj: &mut Object, obj_key: &[u8]) {
    match obj {
        Object::String(bytes, fmt) => {
            *bytes = rc4_apply(obj_key, bytes);
            *fmt = StringFormat::Hexadecimal;
        }
        Object::Array(arr) => {
            for item in arr {
                encrypt_object_recursive(item, obj_key);
            }
        }
        Object::Dictionary(dict) => {
            for (_, val) in dict.iter_mut() {
                encrypt_object_recursive(val, obj_key);
            }
        }
        Object::Stream(stream) => {
            for (k, val) in stream.dict.iter_mut() {
                if k != b"Length" {
                    encrypt_object_recursive(val, obj_key);
                }
            }
            stream.content = rc4_apply(obj_key, &stream.content);
            stream
                .dict
                .set("Length", Object::Integer(stream.content.len() as i64));
        }
        _ => {}
    }
}

fn recover_user_password_from_owner(doc: &Document, owner_pw: &[u8]) -> Option<Vec<u8>> {
    let enc = doc.get_encrypted().ok()?;
    let rev = enc.get(b"R").ok()?.as_i64().ok()?;
    let key_len = (enc
        .get(b"Length")
        .ok()
        .and_then(|o| o.as_i64().ok())
        .unwrap_or(40) as usize)
        / 8;
    let key_len = key_len.clamp(5, 16);
    let o_entry = enc.get(b"O").ok()?.as_str().ok()?;

    let owner_padded = pad_password(owner_pw);
    let mut digest = md5(&owner_padded);
    if rev >= 3 {
        for _ in 0..50 {
            digest = md5(&digest[..key_len]);
        }
    }
    let owner_key = &digest[..key_len];

    let mut data = o_entry.to_vec();
    if rev == 2 {
        data = rc4_apply(owner_key, &data);
    } else if rev >= 3 {
        let mut temp_key = vec![0u8; key_len];
        for i in (1u8..=19).rev() {
            for j in 0..key_len {
                temp_key[j] = owner_key[j] ^ i;
            }
            data = rc4_apply(&temp_key, &data);
        }
        data = rc4_apply(owner_key, &data);
    } else {
        return None;
    }

    Some(data)
}

fn strip_encrypt_marker(doc: &mut Document, encrypt_obj_id: Option<ObjectId>) {
    doc.trailer.remove(b"Encrypt");
    if let Some(id) = encrypt_obj_id {
        doc.objects.remove(&id);
    }
}

/* ------------------------------------------------------------------ */
/* Self-contained RC4 and RFC 1321 MD5 (no extra Cargo.toml deps)     */
/* ------------------------------------------------------------------ */

fn rc4_apply(key: &[u8], input: &[u8]) -> Vec<u8> {
    let mut s = [0u8; 256];
    for (i, slot) in s.iter_mut().enumerate() {
        *slot = i as u8;
    }
    let mut j = 0u8;
    for i in 0..256 {
        j = j.wrapping_add(s[i]).wrapping_add(key[i % key.len()]);
        s.swap(i, j as usize);
    }

    let mut i = 0u8;
    j = 0u8;
    let mut out = Vec::with_capacity(input.len());
    for &b in input {
        i = i.wrapping_add(1);
        j = j.wrapping_add(s[i as usize]);
        s.swap(i as usize, j as usize);
        let k = s[(s[i as usize].wrapping_add(s[j as usize])) as usize];
        out.push(b ^ k);
    }
    out
}

fn md5(data: &[u8]) -> [u8; 16] {
    const S: [u32; 64] = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5,
        9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10,
        15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
    ];
    const K: [u32; 64] = [
        0xD76A_A478, 0xE8C7_B756, 0x2420_70DB, 0xC1BD_CEEE, 0xF57C_0FAF, 0x4787_C62A, 0xA830_4613,
        0xFD46_9501, 0x6980_98D8, 0x8B44_F7AF, 0xFFFF_5BB1, 0x895C_D7BE, 0x6B90_1122, 0xFD98_7193,
        0xA679_438E, 0x49B4_0821, 0xF61E_2562, 0xC040_B340, 0x265E_5A51, 0xE9B6_C7AA, 0xD62F_105D,
        0x0244_1453, 0xD8A1_E681, 0xE7D3_FBC8, 0x21E1_CDE6, 0xC337_07D6, 0xF4D5_0D87, 0x455A_14ED,
        0xA9E3_E905, 0xFCEF_A3F8, 0x676F_02D9, 0x8D2A_4C8A, 0xFFFA_3942, 0x8771_F681, 0x6D9D_6122,
        0xFDE5_380C, 0xA4BE_EA44, 0x4BDE_CFA9, 0xF6BB_4B60, 0xBEBF_BC70, 0x289B_7EC6, 0xEAA1_27FA,
        0xD4EF_3085, 0x0488_1D05, 0xD9D4_D039, 0xE6DB_99E5, 0x1FA2_7CF8, 0xC4AC_5665, 0xF429_2244,
        0x432A_FF97, 0xAB94_23A7, 0xFC93_A039, 0x655B_59C3, 0x8F0C_CC92, 0xFFEF_F47D, 0x8584_5DD1,
        0x6FA8_7E4F, 0xFE2C_E6E0, 0xA301_4314, 0x4E08_11A1, 0xF753_7E82, 0xBD3A_F235, 0x2AD7_D2BB,
        0xEB86_D391,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_le_bytes());

    let mut a0: u32 = 0x6745_2301;
    let mut b0: u32 = 0xEFCD_AB89;
    let mut c0: u32 = 0x98BA_DCFE;
    let mut d0: u32 = 0x1032_5476;

    for chunk in msg.chunks_exact(64) {
        let mut m = [0u32; 16];
        for i in 0..16 {
            m[i] = u32::from_le_bytes([
                chunk[4 * i],
                chunk[4 * i + 1],
                chunk[4 * i + 2],
                chunk[4 * i + 3],
            ]);
        }

        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = match i {
                0..=15 => ((b & c) | ((!b) & d), i),
                16..=31 => ((d & b) | ((!d) & c), (5 * i + 1) % 16),
                32..=47 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | (!d)), (7 * i) % 16),
            };
            let f = f.wrapping_add(a).wrapping_add(K[i]).wrapping_add(m[g]);
            a = d;
            d = c;
            c = b;
            b = b.wrapping_add(f.rotate_left(S[i]));
        }

        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }

    let mut out = [0u8; 16];
    out[0..4].copy_from_slice(&a0.to_le_bytes());
    out[4..8].copy_from_slice(&b0.to_le_bytes());
    out[8..12].copy_from_slice(&c0.to_le_bytes());
    out[12..16].copy_from_slice(&d0.to_le_bytes());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn md5_matches_rfc1321_vectors() {
        assert_eq!(hex(&md5(b"")), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(hex(&md5(b"abc")), "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(
            hex(&md5(b"message digest")),
            "f96b697d7cb7938d525a2f31aaf161d0"
        );
    }

    #[test]
    fn rc4_matches_known_vector() {
        let ct = rc4_apply(b"Key", b"Plaintext");
        assert_eq!(hex(&ct), "bbf316e8d940af0ad3");
        assert_eq!(rc4_apply(b"Key", &ct), b"Plaintext");
    }
}
