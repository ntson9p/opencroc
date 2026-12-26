use resvg::tiny_skia::{Pixmap, Transform};
use resvg::usvg::{
    Font, FontData, FontKey, FontResolver, Group, ImageHrefResolver, ImageKind, Node, Options,
    Resolvers, Tree,
};
use skrifa::instance::{LocationRef, Size};
use skrifa::metrics::GlyphMetrics;
use skrifa::{FontRef, MetadataProvider};
use std::fmt;
use std::sync::Arc;

/// Sides of a picture, in pixels.
const MOST: u32 = 8000;
/// Pixels of all images in a drawing, in millions. A million of them needs 4 MB and
/// about 10 ms.
const MOST_MILLIONS: f64 = 100.0;
/// Letters at least this heavy use the bold font.
const BOLD: u16 = 550;

type Bytes = Arc<dyn AsRef<[u8]> + Send + Sync>;

/// Why there is no picture.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    /// The images have too many pixels. The user can change that.
    TooLarge(String),
    /// Something that whoever calls this has done wrong.
    Wrong(String),
}

impl fmt::Display for Failure {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (Self::TooLarge(text) | Self::Wrong(text)) = self;
        formatter.write_str(text)
    }
}

/// How many pixels have to be read for all images. Each use of an image counts.
fn image_pixels(group: &Group) -> f64 {
    let pixels = |node: &Node| match node {
        Node::Group(group) => image_pixels(group),
        Node::Image(image) => match image.kind() {
            ImageKind::SVG(tree) => image_pixels(tree.root()),
            _ => f64::from(image.size().width()) * f64::from(image.size().height()),
        },
        _ => 0.0,
    };
    group.children().iter().map(pixels).sum()
}

#[derive(Default)]
struct Fonts(Vec<Bytes>);

impl Fonts {
    /// Which font usual or bold letters have.
    fn place(&self, bold: bool) -> Option<usize> {
        let last = self.0.len().checked_sub(1)?;
        Some(last.min(usize::from(bold)))
    }

    fn get(&self, place: usize) -> Option<FontRef<'_>> {
        FontRef::new((**self.0.get(place)?).as_ref()).ok()
    }

    fn has(&self, place: usize, letter: char) -> bool {
        self.get(place)
            .is_some_and(|font| font.charmap().map(letter).is_some())
    }

    /// Another font that has this letter.
    fn other(&self, letter: char, not: impl Fn(usize) -> bool) -> Option<usize> {
        (0..self.0.len()).find(|place| !not(*place) && self.has(*place, letter))
    }
}

/// Every text uses our own fonts, whichever family it asks for. So a picture looks
/// the same on every computer.
impl FontResolver for Fonts {
    fn select_font(&self, font: &Font) -> Option<FontKey> {
        self.place(font.weight() >= BOLD)
            .map(|place| FontKey(place as u64))
    }

    fn select_fallback(&self, letter: char, _: &Font, used: &[FontKey]) -> Option<FontKey> {
        self.other(letter, |place| used.contains(&FontKey(place as u64)))
            .map(|place| FontKey(place as u64))
    }

    fn load(&self, key: FontKey) -> Option<FontData> {
        let data = Arc::clone(self.0.get(usize::try_from(key.0).ok()?)?);
        Some(FontData { data, index: 0 })
    }
}

#[derive(Default)]
pub struct Painter {
    fonts: Fonts,
}

impl Painter {
    /// # Errors
    /// If this is not a font.
    pub fn add_font(&mut self, data: &[u8]) -> Result<(), String> {
        FontRef::new(data).map_err(|error| format!("Not a font: {error}"))?;
        self.fonts.0.push(Arc::new(data.to_vec()));
        Ok(())
    }

    /// # Errors
    /// If the drawing cannot be read, or the picture would be too large.
    pub fn draw(&self, svg: &[u8], width: u32) -> Result<Vec<u8>, Failure> {
        let resolvers = Resolvers {
            image_href: ImageHrefResolver {
                resolve_data: ImageHrefResolver::default_data_resolver(),
                // Images are part of the drawing. Nothing is loaded from elsewhere.
                resolve_string: Box::new(|_, _, _| None),
            },
            font: &self.fonts,
        };
        let tree = Tree::from_data(svg, &Options::default(), &resolvers)
            .map_err(|error| Failure::Wrong(format!("The drawing cannot be read: {error}")))?;
        let scale = width as f32 / tree.size().width();
        let height = (tree.size().height() * scale).ceil();
        if width == 0 || width > MOST || !(1.0..=MOST as f32).contains(&height) {
            let text = format!("A picture of {width} by {height} pixels is not possible.");
            return Err(Failure::Wrong(text));
        }
        let millions = image_pixels(tree.root()) / 1e6;
        if millions > MOST_MILLIONS {
            return Err(Failure::TooLarge(format!(
                "The images have {millions:.0} million pixels together. At most {MOST_MILLIONS} million are possible."
            )));
        }
        let mut pixels = Pixmap::new(width, height as u32)
            .ok_or_else(|| Failure::Wrong("There is not enough memory.".to_string()))?;
        resvg::render(
            &tree,
            Transform::from_scale(scale, scale),
            &mut pixels.as_mut(),
        );
        pixels
            .encode_png()
            .map_err(|error| Failure::Wrong(format!("The picture cannot be written: {error}")))
    }

    /// The width of a text whose letters are 1 high. Without a font, a guess.
    #[must_use]
    pub fn text_width(&self, text: &str, bold: bool) -> f64 {
        let Some(usual) = self.fonts.place(bold) else {
            return text.chars().count() as f64 / 2.0;
        };
        let width = |place: usize, letter: char| {
            let font = self.fonts.get(place)?;
            let glyph = font.charmap().map(letter).unwrap_or_default();
            GlyphMetrics::new(&font, Size::new(1.0), LocationRef::default()).advance_width(glyph)
        };
        text.chars()
            .map(|letter| {
                let place = if self.fonts.has(usual, letter) {
                    usual
                } else {
                    let other = self.fonts.other(letter, |place| place == usual);
                    other.unwrap_or(usual)
                };
                f64::from(width(place, letter).unwrap_or(0.5))
            })
            .sum()
    }
}
