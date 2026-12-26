//! What does not need a font. The fonts belong to the MCP program, whose tests draw
//! whole circuits with them.

#![allow(clippy::expect_used)] // Helpers of tests may fail a test.

use lab_picture::{Failure, Painter};
use resvg::tiny_skia::{Pixmap, PremultipliedColorU8};

fn drawing(content: &str) -> String {
    format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10" width="20" height="10">{content}</svg>"#
    )
}

fn picture(content: &str, width: u32) -> Pixmap {
    let png = Painter::default()
        .draw(drawing(content).as_bytes(), width)
        .expect("a picture");
    Pixmap::decode_png(&png).expect("a PNG file")
}

fn colour(pixel: Option<PremultipliedColorU8>) -> [u8; 4] {
    let pixel = pixel.expect("a pixel inside of the picture");
    [pixel.red(), pixel.green(), pixel.blue(), pixel.alpha()]
}

const LEFT_RED: &str = r##"<rect width="10" height="10" fill="#ff0000"/>"##;

#[test]
fn draws_as_wide_as_wanted() {
    let picture = picture(LEFT_RED, 200);
    assert_eq!((picture.width(), picture.height()), (200, 100));
    assert_eq!(colour(picture.pixel(50, 50)), [255, 0, 0, 255]);
    assert_eq!(colour(picture.pixel(150, 50)), [0, 0, 0, 0]);
}

#[test]
fn is_the_same_every_time() {
    let draw = || {
        Painter::default().draw(
            drawing(r##"<circle cx="7.3" cy="5.1" r="3.7" fill="#0b6b61"/>"##).as_bytes(),
            333,
        )
    };
    assert_eq!(draw(), draw());
    assert!(draw().is_ok());
}

#[test]
fn shows_images_inside_of_the_drawing_and_loads_no_others() {
    let mut blue = Pixmap::new(2, 2).expect("a small picture");
    blue.fill(resvg::tiny_skia::Color::from_rgba8(0, 0, 255, 255));
    let data: String = blue
        .encode_png()
        .expect("a PNG file")
        .chunks(3)
        .map(base64)
        .collect();
    let inside = format!(
        r#"<image width="20" height="10" preserveAspectRatio="none" href="data:image/png;base64,{data}"/>"#
    );
    assert_eq!(colour(picture(&inside, 20).pixel(10, 5)), [0, 0, 255, 255]);

    // A file that exists, by its name and by its address.
    let file = concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml");
    for address in [file.to_string(), format!("file://{file}")] {
        let outside = format!(r#"{LEFT_RED}<image width="20" height="10" href="{address}"/>"#);
        assert_eq!(colour(picture(&outside, 20).pixel(5, 5)), [255, 0, 0, 255]);
    }
}

/// The beginning of a PNG file, which tells its size.
fn head_of_png(width: u32, height: u32) -> String {
    let mut data = vec![0x89, b'P', b'N', b'G', 13, 10, 26, 10, 0, 0, 0, 13];
    data.extend(b"IHDR");
    data.extend(width.to_be_bytes());
    data.extend(height.to_be_bytes());
    data.extend([1, 0, 0, 0, 0, 0, 0, 0, 0]);
    data.chunks(3).map(base64).collect()
}

#[test]
fn refuses_images_that_need_too_much_memory() {
    let image = |width, height| {
        let data = head_of_png(width, height);
        format!(
            r#"<g opacity="0.5"><image width="20" height="10" href="data:image/png;base64,{data}"/></g>"#
        )
    };
    let draw = |content: String| Painter::default().draw(drawing(&content).as_bytes(), 20);
    let one = draw(image(20_000, 20_000)).expect_err("no picture");
    assert!(matches!(&one, Failure::TooLarge(text) if text.contains("400 million")));
    // It counts what has to be read, not what is different.
    let many = image(4_000, 3_000).repeat(9);
    assert!(matches!(draw(many), Err(Failure::TooLarge(_))));
    // Damaged images are left out, as before.
    assert!(draw(image(4_000, 3_000).repeat(8)).is_ok());
}

/// Three bytes as four letters.
fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let byte = |i: usize| u32::from(bytes.get(i).copied().unwrap_or(0));
    let all = byte(0) << 16 | byte(1) << 8 | byte(2);
    (0..4)
        .map(|i| {
            if i > bytes.len() {
                '='
            } else {
                LETTERS[(all >> (18 - 6 * i) & 63) as usize].into()
            }
        })
        .collect()
}

#[test]
fn says_why_there_is_no_picture() {
    let painter = Painter::default();
    let reason = |svg: &str, width| {
        let failure = painter.draw(svg.as_bytes(), width);
        failure.expect_err("no picture").to_string()
    };
    assert!(reason("<p>Hello</p>", 100).contains("cannot be read"));
    assert!(reason("", 100).contains("cannot be read"));
    assert!(reason(&drawing(LEFT_RED), 0).contains("not possible"));
    assert!(reason(&drawing(LEFT_RED), 8001).contains("not possible"));
    // As narrow as allowed, but far too high.
    let high =
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1000" width="1" height="1000"/>"#;
    assert!(reason(high, 100).contains("not possible"));
}

#[test]
fn needs_real_fonts() {
    let mut painter = Painter::default();
    assert!(painter.add_font(b"not a font").is_err());
    assert!(painter.add_font(b"").is_err());
    // Without any font, texts are missing, but nothing breaks.
    assert!((painter.text_width("abcd", false) - 2.0).abs() < 1e-12);
    let text = drawing(r#"<text x="1" y="8" font-size="8">abc</text>"#);
    assert!(painter.draw(text.as_bytes(), 100).is_ok());
}
