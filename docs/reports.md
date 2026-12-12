# Reports

The **Report** tab collects your plot pages, model checks, measurements and attachments into a report. It can produce
**HTML**, a single self-contained file, or **PowerPoint**, built on your own template.

The tab has three parts:
- **Slides** (left): a thumbnail of each slide in order. Untick a plot page to leave it out; click a thumbnail to jump to
  it in the preview.
- **Preview** (centre): the report as it will look, refreshed as you change things, with **Export PowerPoint** and
  **Export HTML** above it.
- **Report, Template and Contents** (right): title, author, logos, the PowerPoint template, slides or document layout,
  and what else to include.

![The report tab](images/report-editor.png)

![PowerPoint built on a template](images/pptx-corporate-template.png)

## Report details

| Field | Notes |
|---|---|
| Project title, subtitle | e.g. "Front rail crush – design loop 3" |
| Prepared by | your name |
| Generated | stamped automatically with date, time and time zone |
| Supplier logo, customer logo | optional; nothing is built in. Remembered on this computer; remove with **Remove** or **Tools → Settings → Remove saved logos** |
| Show logos on plots and 3D views | puts the uploaded logos on every 2D plot and 3D view, and in their PNG exports |

## What goes in

- **Plot pages:** every plot page unless you untick it in the slide list, each with a table of its curves (max, min, final value, unit, operations).
- **Model checks:** the insight cards of each run.
- **Measurements:** the text output of the Measure section (statistics, crush metrics).
- **Attachments:** HTML animations, GIF, MP4/WebM and images. d3plot views added with **Model → Add views to report** (or the report button in the D3plot toolbar) land here as images.

## HTML report

**Export HTML** writes one file with everything embedded: plot images, tables, logos and attachments. You can email it,
archive it, or open it offline.

- **Document** layout: a scrolling page with a header.
- **Slides** layout: uses the PowerPoint template's look (colours, fonts, background, master graphics and bands) and keeps content clear
  of the template's graphics. **▶ Present** shows one slide at a time (arrow keys, `Esc`), and printing gives one slide per page.
- An HTML animation that loads other local files (separate `.js` or images) can only bring what is inside the file itself.

## PowerPoint report

**Export PowerPoint** (or **Report → Export PowerPoint…**) writes a `.pptx` file.

**The template is kept unchanged.** The output is a copy of your `.pptx` or `.potx` file. Slide size, slide masters,
layouts, theme, fonts and media are copied byte for byte. Only the template's example slides, and media used only by them, are removed. A `.potx` becomes a `.pptx`.

**Slides:**
- **Title slide:** the template's Title layout, with project title, subtitle, author, date and runs, plus logos if uploaded.
  *Hide supplier logo on slides* is for templates that already carry your logo.
- **One slide per plot page:** the template's Title-and-Content layout. The plot is rendered at three times resolution in the exact shape
  of the layout's content area. A short curve table sits under the plot; longer tables go on their own slides.
- **Model checks and measurements:** native PowerPoint tables and text that you can edit.
- **Attachments:** images and GIFs (which animate), MP4 videos (which play in PowerPoint), and a note slide for HTML animations,
  because PowerPoint can't play HTML.
- **Date, footer and slide-number placeholders:** filled in wherever the template's layout has them.
- **Document properties:** title, author and date are set.

Without a template, a built-in 16:9 template is used.

![Built-in template](images/pptx-default-template.png)

The output is checked with python-pptx and rendered with LibreOffice in testing. If PowerPoint itself reports a problem with a file,
please open an issue with the template if you can share it.
