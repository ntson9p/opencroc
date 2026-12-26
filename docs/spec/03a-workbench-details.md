# 03a · Workbench details (R1)

The exact behaviour behind the requirements in [03](03-workbench.md) and the first table of [04](04-circuits.md). Tests are written from this page. Lengths on the bench are in millimetres (mm) at 100% zoom.

## Layout

Limits are in **letters**: 1 letter is the size of text that the user has chosen in the browser, usually 16 pixels. So somebody who doubles the text gets the layout of a window half as large.

| Window | Usually | Layout |
|---|---|---|
| At least 56.25 letters wide | 900 pixels | Library on the left, below the activity if there is one; bench in the middle, with scenes, graphs and tables below it; properties on the right |
| Narrower, or lower than 30 letters | | Library and properties slide in over the bench, but never over an activity. An activity stands above the bench |
| Phones, narrower than 37.5 letters | 600 pixels | Run controls and other tools take one row each and are icons only. The activity has its buttons beside the steps |
| Phones held sideways, low windows and labs in other pages: at least 37.5 letters wide, and lower than 30, or than 36 if library and properties slide in | 480 and 576 pixels | The activity stands beside the bench and scrolls by itself |

- The bench is always at least 11 lines of text high, and graphs 13. If the window is too low for everything that is open, the page scrolls. Nothing ever has to be scrolled sideways, except a row of buttons or a table.
- While the user has not moved or zoomed the bench, it always shows the whole scene, also after its size has changed. It leaves room for the buttons for zooming, and for the buttons of a selected part, so that they cover nothing.
- A message such as "Saving …" never moves anything else.
- **Small screens**: values on the bench are never written smaller than 9 pixels. If a label would be smaller, the value stands there alone, without its name. Other texts are left out once nobody could read them.

## Things on the bench

Everything on the bench is a part: a lamp, a text, a ruler or a slider. So moving, copying, aligning, locking and undo work the same way for all of them. Part types that begin with `common.` can be used in every subject. The engines never see them.

| Group | Types |
|---|---|
| Notes | `text`, `image`, `arrow`, `line`, `rectangle`, `ellipse` |
| Instruments | `ruler`, `protractor`, `stopwatch` |
| Displays | `number`, `bar` |
| Controls | `slider`, `button` |

Graphs and tables are not on the bench but in a panel below it, which opens when the first one is added.

## Building

| Topic | Rule |
|---|---|
| Adding | **Drag** from the library. Or **click** a part in the library and click where it should go; Escape cancels. Or press **Enter** on it, or click it a second time: it is placed on the free spot that is nearest to the middle of the view, not on a part and not on a wire |
| Library | Shows the parts up to the level of the lab. "Show parts of all levels" and a search show all of them |
| Names | Parts are numbered by the letter of their symbol, such as R1 and R2. A name counts within one scene |
| Grid | 5 mm. Holding Alt switches all snapping off |
| Connection points | If a free connection point of a moved part comes within 6 mm of a point of another part, the part jumps so that both meet. On release they are connected. If the part has two points and lies on a wire that begins there, it goes into that wire instead of only touching, as when it is dropped on the wire |
| Dropping on a wire | A part is inserted if its centre is within 6 mm of the wire. A part with two connection points turns to the direction of the wire. Any other part is inserted only if exactly two of its points lie on the wire. Two wires from the same point look like one as long as they lie on top of each other, so the part goes into both |
| Dropping on a part | If the centres are within 8 mm and the new part fits, the app asks whether to replace the old one. It fits if every connected point has a partner: the point of the same name, or, if both parts have two points, the one in the same place of the order. The new part keeps its own name, and what shows or controls it. A new part never asks about an equal one: somebody who puts a second one there has another reason |
| Several parts | Shift + click adds or removes one. Shift + drag on the empty bench draws a frame. On touch screens, "Select several" does both |
| Align | Left, centre, right, top, middle, bottom. Needs two or more parts |
| Paste | Copies keep their wires to each other. With the keyboard, they appear at the mouse if it is over an empty place. Otherwise, and with the button for people without a keyboard, they appear 10 mm to the right of the last ones and below them |
| Deleting | Removes a part together with its wires, up to the next part or branch. A branch is removed in the same way. Without a corner that only bends it, a wire is straight there |
| Undo and redo | Show the scene in which something changes |

### Wires

- A wire is drawn by dragging from one connection point to another. Or click the first point, then any empty places for corners, then the last point.
- Wires run horizontally and vertically by themselves. They leave a part in the direction of its connection point and avoid crossing parts where a simple route exists. While something is dragged, only its own wires and those that it lies on look for a new way. The others stay where they are until it is dropped.
- Dragging a wire makes a **corner** that stays where it was dropped. A corner is a part of the type `circuit.junction` with one connection point. It has no electrical effect.
- Starting or ending a wire on another wire makes a corner there and joins both. A place where three or more wires meet has a dot. Wires that cross without a dot are not connected.
- A corner disappears when its last wire is removed.

### Locks

| Lock | Effect |
|---|---|
| Part | It cannot be moved, turned, changed or removed. Wires can still be joined to it, so a teacher can set out parts for students to connect |
| Scene | The same for all its parts. Nothing can be added, no wire changed, and the scene cannot be removed |

What belongs to something goes with it, even if it is locked itself: displays and controls with their part, corners with their wire. Whoever wants to keep them locks the part too.

In both cases, a property can still be changed if a slider or button in the scene controls it: with that control, by using the part, or in its properties. Graphs, tables and the way a scene is shown are never locked, so students can always measure. Locks protect against accidents. Anyone can open them. They count for every command, wherever it comes from.

## Values

**Typing.** A number may be followed by a prefix and a unit. Spaces do not matter, and both `.` and `,` are decimal signs.

| Typed | In a field in | Meaning |
|---|---|---|
| `4k7`, `4k7 Ω` | Ω | 4,700 Ω. A prefix can stand for the decimal sign |
| `10 µF`, `10u` | F | 0.00001 F |
| `0.1 M` | Ω | 100,000 Ω |
| `5 M` | m | 5,000,000 m. Prefixes come before units in the wrong case |
| `100k` | without a unit, such as a gain | 100,000 |
| `0.5 MV/s` | V/s | 500,000 V/s |
| `0.1 M` | mol/L (chemistry, R4) | 0.1 mol/L |
| `20 mA` | A | 0.02 A |
| `25 °C`, `25`, `298.15 K` | K, a temperature | 298.15 K |
| `3950`, `3950 K` | K, a constant such as B of a thermistor | 3,950 K |

Prefixes: p, n, u or µ, m, k or K, M, G. `m` and `M` are different. They may stand before every unit except °C, °, mm and kelvin. The ends of sliders and bars are typed in the unit of what they control or show. Another unit than that of the field is refused. Fields without a unit also understand `%`.

**Showing.** Values are shown with a prefix, so that one to three digits stand before the decimal sign. Temperatures are shown in °C. Voltages below 1 nV and currents below 1 nA are shown as 0: they are only the calculation's own rounding.

**Readings** are calculated by the engine's host, from all steps of the engine, so what they show does not depend on the screen.

- A reading is the average over the last tenth of a real second. Where a supply or a clock has a period that fits into this time, the average covers a whole number of periods, so it stands still.
- What adds up (energy, charge), what is counted, and what is only yes or no has no average. The value of this moment is shown.
- If a voltage or a current changes its direction all the time, the effective (root mean square) value over the same time is shown instead, marked with `~`. This also holds for wires. "All the time" means that both directions reach at least 1% of the largest value, and that either whole periods are known or the direction has changed at least three times.
- In slow motion, a period no longer fits into a tenth of a second, and readings follow the changes.
- While the lab is paused, readings show the value of this moment, unless whole periods are known. Then the average or effective value stays.
- On a slow device, a tenth of a real second is only a few steps. Readings then cover less, so that they still change several times per second.
- **Where to find them.** With a mouse, the values of a part or a wire stand beside the pointer. With a finger or a pen, they appear after a tap and stay until the next one. The properties show the values of the selected part or wire, and below each connection of a part those of the wire there. So no value needs a mouse.

| Level | Digits | Accuracy |
|---|---|---|
| Starter | Whole numbers; one decimal below 10 | On request |
| Standard | 3 significant figures | On request |
| Advanced | 4 significant figures | With ± |

What the user typed is never rounded. At every level, a reading with the grade "trend only" is marked with ≈, in words for screen readers. An ohmmeter whose ends nothing joins shows “> 1.00 GΩ”, the most that it can measure.

## Running

| Topic | Rule |
|---|---|
| Speeds | 0.001× to 100× in steps of 1–2–5 |
| Step | Advances by 20 ms × speed |
| Reset | Time returns to zero, and with it charges, temperatures, broken parts and graphs, exactly as before the first run. Edits stay, such as a switch that was closed meanwhile. Undo takes them back |
| Operating parts | A click switches a switch, a logic input or a circuit breaker. Push buttons act while they are held down. Parts with an adjustable value, such as a potentiometer, or the light on a light-dependent resistor, show a slider while they are selected. Whoever only uses a part, for example moves a slider, sees no buttons for editing it |
| Problems | Shown next to the part, in plain words, with a suggestion. At most three at once, the most important ones first, and how many more there are. They never cover each other. A short circuit stays visible for at least one second, because with alternating voltage it comes and goes. After a part has broken, the open circuit that follows is not explained as well |
| Motors | Turn on the screen in the right direction. Slow turning is shown as it is; faster turning is shown in proportion: the fastest motor of the scene since the last reset turns 1.5 times per second, because more would only flicker |

### Moving dots

Dots stand 10 mm apart on the wires. **Each dot stands for the same charge**, so as many dots arrive at a branch as leave it, and twice the current moves them twice as fast. The charge is written on the bench, for example "1 dot = 5 mC".

The charge per dot is 1, 2 or 5 × 10ⁿ coulomb. It is chosen so that the largest current since the start, averaged over each picture, moves the dots at 25 to 62.5 mm per real second. It grows when a larger current flows. Once, half a second after the start, it is chosen anew from the last quarter of a second, because the inrush current of a cold lamp would otherwise make the dots slow for ever. It is also chosen anew after a reset, when the speed changes, when another scene is shown, and after an edit if the dots would otherwise seem to stand still. Currents below 1 nA are not shown.

With alternating current the dots move to and fro, which is hard to see at 50 Hz unless the lab runs slowly.

Where parallel wires join the same two points, the engine cannot know how the current divides. The app shows it as if all wires had the same small resistance.

If the device asks for reduced motion, arrows show the direction instead, and their size the current.

### Wire colours

Off by default. When on, the colour goes from blue (below 0 V) over grey (0 V) to orange (above 0 V). The strongest colour stands for the largest voltage since the start. Each piece of wiring also shows its voltage as a number.

### Pictures and symbols

A scene shows pictures or symbols. Unless the author has chosen, pictures are shown at Starter level and symbols otherwise. 

The style of the symbols is a choice of the user, like the language, and not part of the lab:

| Style | Symbols |
|---|---|
| School | IEC 60617, but logic gates and amplifiers have the well-known curved and triangular shapes, as in most schoolbooks. The default outside the USA |
| IEC | IEC 60617 throughout |
| American | ANSI, for example a zigzag line for a resistor. The default if the device is set to the USA |

Pictures of resistors show the colour rings of their value if it has at most two significant digits.

## Measuring

| Topic | Rule |
|---|---|
| Recording | While the lab runs, quantities in graphs are recorded at every step of the calculation, but not more often than 200 times per screen frame at 60 frames per second (500 times if there is a loudspeaker, for its pitch) |
| Jumps | When a switch, a clock or an edit changes a value at once, the values just before and just after are both recorded, for the same moment. The line is vertical there. The cursor shows the later one |
| Limit | 100,000 moments. When it is reached, the newest 25,000 stay as they are. The time before is divided into equal spans, and of each span every line keeps its first, lowest, highest and last point. About half of the points are left, and the picture looks the same |
| Axes | Any quantity or time across; up to 8 quantities up. Each unit gets its own strip with its own scale. The strips lie above each other and share the axis across |
| Zoom and pan | Wheel or pinch; drag; the buttons; the keys + and −, 0 for everything, and Shift with the arrows to move |
| Cursor | Shows the values of all lines at one moment. It moves with the pointer, the arrow keys, or Page Up and Page Down for larger steps. The keys A and B set the marks |
| Gradient | Of the straight line through the recorded points just before and after the cursor, 1% of the visible width apart. Next to a jump, only the side of the cursor counts |
| Area | Between one chosen line and zero, from mark A to mark B. Trapezium rule. Above zero counts as positive and below zero as negative, whether x grows or falls with time. None for temperatures, because 0 °C is nothing special |
| Best fit | Least squares for y = mx + c or y = mx, over the visible points of one line. Shows m and c with units, and R², which compares the line with a level one through the mean. The axis across then begins at zero, so that people see where the line meets the other axis, unless the points would take less than half of it |
| Theory curve | A formula in x, in SI units without prefixes, but temperatures in °C as on the axes. If time is across, it appears as soon as something has been recorded, so that students can predict it first |

**Temperatures** are in °C in graphs, tables, formulas, gradients, fits and CSV files, because these are the numbers that people see. Files store kelvin.

**Formulas** may contain numbers, `x` (or `t` if time is across), `+ − * / ^`, brackets, `pi`, `e` and the functions `sqrt sin cos tan asin acos atan exp ln log abs`. Angles are in radians, `log` is base 10. `2x` means `2*x`, and `-x^2` means `-(x^2)`. A function without brackets takes everything up to the next sign: `sin 2x` means `sin(2*x)`. Only a root takes just one number or name: `√2x` means `√(2)*x`. `×`, `·`, `÷`, `²`, `³`, `√` and `π` are understood.

**Tables** have columns of three kinds: a measured quantity or time, typed numbers, or a formula with other columns, such as `c2/c1`. "Record a row" stores the present readings. Tables hold up to 1,000 rows and 12 columns. Their columns can be shown in a graph. CSV files use the decimal sign of the chosen language, with `;` between the values if that sign is a comma.

**Accuracy.** Every shown quantity can tell its grade, tolerance, method and sources ([11](11-accuracy.md)). Typed, calculated and fitted values have no grade.

**Measurement errors.** Two settings per scene, both 0 by default:

- *Systematic*: every reading is too large by this share, from −20% to 20%.
- *Random*: the standard deviation of a reading as a share of its size, up to 20%.

reading = value × (1 + systematic + random × z), where z is a random number with mean 0 and standard deviation 1, and temperatures are taken in °C. It depends only on the seed of the lab, the quantity and the simulated time, so the same lab gives the same readings everywhere. What is counted, or is only yes or no, has no error. z is the sum of 12 evenly distributed numbers minus 6, which is close to a normal distribution. While errors are on, the bench says so. They change what displays, graphs and tables show, never the calculation or the checks of an activity.

The accuracy of a reading is asked for again every second while the lab runs, because it depends on what happens, and after every pause, step and edit.

## Presenting

| Topic | Rule |
|---|---|
| Images | PNG, JPEG or WebP. Images wider or higher than 2,000 pixels are made smaller. Each needs a description, or is marked as decoration. The app reminds the author until one of both is done. Decoration is left out of the text description, except for whoever can edit the lab |
| Stopwatch | Measures simulated time |
| Slider | For one number, with its own limits. Moves in 100 steps, or on a logarithmic scale if the limits are more than 1,000 times apart and positive |
| Button | Switches a yes/no property over, or sets a property to a given value. Unless it has a text of its own, it says which property, and whether that is on or what it will be set to |
| Part tray | A list of part types for one scene. While it exists, the library shows only these |
| Full screen | Hides everything except the bench, its scenes, and larger run controls. Where the browser has no full-screen mode, as on iPhones, the app fills the window |
| Export | PNG at twice the size, or SVG. Shows the whole scene as it is at this moment, in the light colours even if the screen is dark. Texts keep the width that they have on the bench, whichever letters the other program has |

## Activities

An activity belongs to a lab. Each step has a text and may have a picture, a scene to show, a hint, and checks. All checks of a step must be true at the same moment; the step is then done and stays done. Steps without checks are done when the student goes on. A student can always go on and back.

**Scenes.** A step belongs to the scene that it names, or else to that of the nearest step before it which names one. Steps before all of these belong to the first scene. Going to a step shows its scene, and its checks only look there. If no step names a scene, checks look at whichever scene is shown.

**Changes by the author.** What has been done counts for one version of the activity. After every change of the activity, nothing is done. A check about a part that no longer exists stays, is marked in the editor, and is never true.

| Check | True if |
|---|---|
| `value` | A quantity, or the time since the last reset, lies between a lower and an upper limit. At least one limit is needed |
| `connected` | Wires join two connection points, directly or through others |
| `loop` | These parts, with nothing but wires between them, form one closed loop, in any order and either way round. A closed switch that is not named counts as a wire. Two parts side by side are a loop as well. Only for parts with two connection points |
| `property` | A property has a given value |
| `parts` | At least so many parts of a type are in the scene |
| `rows` | A table has at least so many different rows that are not empty |
| `whole` | Nothing is broken, and no fuse has blown |

After a change, the checks `value` and `whole` wait for new measurements. While the lab is running, that means until the meters have covered a tenth of a real second again. In scenes with logic, comparators or relays, which answer with a delay, and with alternating current, which needs a whole period, time must always go on. If a circuit cannot be calculated, neither of them is true.

Checks are looked at ten times per second. What a student has done is not stored in the lab.

The app brings its own activities along, see [03b](03b-activities.md). "Examples" in the menu lists them by level, with their syllabus sections.

A lab opens with its first graph or table. One that is added later comes to the front.

An activity states its author, licence and syllabus sections. Its level is that of the lab, and its languages are those of its texts.

## Saving and sharing

| Topic | Rule |
|---|---|
| Automatic saving | Half a second after each change, and at once when the page is hidden. Every lab has its own entry under "My labs" |
| When saving fails | For example because the storage is full. The app says so until something could be stored again, and tries with every change. It asks before the page is closed |
| Opening another lab | The present one stays under "My labs". Only if it could not be stored does the app ask first |
| Shared links and files | Become an entry of their own with the first change. They never replace another one |
| Two tabs | A lab that is open in another tab is opened as a copy. Browsers only allow this over https. Without it, the tab that stores last wins |
| Deleting | A lab that is open, in this tab or another one, stays on the screen. It becomes a new entry with the next change. The same holds when the browser's data is deleted |
| Clearing | "My labs" says that clearing the browser's data deletes them, and offers to download all in one ZIP file. Labs that are damaged or too large are named |
| Images | Only images that the lab shows are stored, saved and shared. All of them together must fit into a file of 20 MB |
| Offline | After the first visit everything works without a network. A new version is loaded in the background and used from the next start, when all tabs of the app were closed |
| Embedding | `?embed=view` shows the bench, run controls, displays, controls, graphs and tables, and allows nothing else to change. Graphs and tables cannot be closed there, because nothing could open them again. `?embed=full` is the whole app. Neither saves automatically |

## Keyboard

Tab moves between the parts in the list of the bench. The part with the focus has a frame. The first six rows need the focus there. The others work everywhere except where something is typed or in the areas beside the bench.

| Key | Effect |
|---|---|
| Arrows | Move by 5 mm |
| Space | Operate: switch, press |
| Enter | Go to the properties |
| Shift + Enter | Add to the selection or remove from it |
| R, F | Turn by 90°, flip |
| W | Go to the connections of the part. Each point has a list of everything it can be connected to. Choosing there does nothing yet, the button next to it connects |
| Delete, Backspace | Remove what is selected, parts or a wire |
| Ctrl + A, C, X, V, D | Select all, copy, cut, paste, duplicate |
| Ctrl + Z, Y | Undo, redo. Work everywhere |
| Escape | Give up the present action, or select nothing. In the properties: back to the part. In a field: the old value; long texts keep what was typed |

The first Tab of the page leads to a button "Go to the bench", so nobody has to go through the library each time. **The focus is never lost**: if the button or field with the focus disappears, what stands in its place gets it, or else the nearest neighbour. After a dialog has closed, it returns to where it was. Pressing on the bench moves it there, so that Delete and the arrows are meant for what was just chosen.

## Text description

Screen readers get the bench as a list. Each part says its name, what it is connected to, its present values and problems. A part with two connected points reads as in "Lamp 1 connects Battery 1 + to Switch 1 a". Wires that only pass through corners are described by their ends.

Every part has a description of its own with its present values, whichever part has the focus. Displays say their value, controls what they control and how that is set, and stopwatches the time. While the lab runs, these texts would change all the time, so they are only written anew when the focus moves to a part, and whenever the lab stands still.

## Sound

Buzzers, bells and loudspeakers sound while the lab runs, louder with larger values. They also show waves whose size follows the loudness. Sound is off in labs opened from a link or embedded, until the user switches it on. Pitches are an illustration, except for a loudspeaker: it plays the frequency of its current, from 20 Hz to 5 kHz, as it is at normal speed. When the lab runs faster than normal, loudspeakers are silent, because the recorded moments are too few to tell the pitch.
