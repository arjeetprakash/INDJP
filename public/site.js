const menuButton = document.querySelector(".menu-toggle");
const primaryNavigation = document.querySelector("#primary-nav");

if (menuButton && primaryNavigation) {
  menuButton.addEventListener("click", () => {
    const expanded = menuButton.getAttribute("aria-expanded") === "true";
    menuButton.setAttribute("aria-expanded", String(!expanded));
    primaryNavigation.classList.toggle("is-open", !expanded);
  });
}

const galleryDialog = document.querySelector("[data-image-gallery]");

if (galleryDialog) {
  const pickerGrid = galleryDialog.querySelector("[data-picker-grid]");
  const searchInput = galleryDialog.querySelector("[data-picker-search]");
  const uploadForm = galleryDialog.querySelector("[data-picker-upload]");
  const uploadStatus = galleryDialog.querySelector("[data-picker-upload-status]");
  let activeImageInput;
  let galleryImages = [];

  const chooseImage = (image) => {
    if (!activeImageInput) return;
    activeImageInput.value = image.url;
    activeImageInput.dispatchEvent(new Event("input", { bubbles: true }));
    galleryDialog.close();
  };

  const renderImages = () => {
    const search = searchInput.value.trim().toLocaleLowerCase();
    pickerGrid.replaceChildren();
    const matches = galleryImages.filter((image) =>
      image.name.toLocaleLowerCase().includes(search),
    );
    if (!matches.length) {
      const empty = document.createElement("p");
      empty.className = "empty-admin";
      empty.textContent = "No images match your search.";
      pickerGrid.append(empty);
      return;
    }

    matches.forEach((image) => {
      const card = document.createElement("button");
      card.className = "image-picker-card";
      card.type = "button";
      card.addEventListener("click", () => chooseImage(image));
      const preview = document.createElement("img");
      preview.src = image.url;
      preview.alt = "";
      preview.loading = "lazy";
      const caption = document.createElement("span");
      caption.textContent = image.name;
      card.append(preview, caption);
      pickerGrid.append(card);
    });
  };

  const loadImages = async () => {
    const response = await fetch("/admin/media/library", {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error("Could not load the media gallery.");
    const result = await response.json();
    galleryImages = result.images;
    renderImages();
  };

  document.querySelectorAll("[data-open-image-gallery]").forEach((button) => {
    button.addEventListener("click", async () => {
      activeImageInput = document.getElementById(button.dataset.target);
      uploadStatus.textContent = "";
      searchInput.value = "";
      try {
        await loadImages();
        galleryDialog.showModal();
      } catch (error) {
        uploadStatus.textContent = error.message;
      }
    });
  });

  document.querySelectorAll("[data-image-url]").forEach((input) => {
    const preview = document.querySelector(
      `[data-image-preview="${CSS.escape(input.id)}"]`,
    );
    if (!preview) return;
    input.addEventListener("input", () => {
      const image = preview.querySelector("img");
      const hasImage = Boolean(input.value.trim());
      image.src = input.value.trim();
      preview.hidden = !hasImage;
    });
  });

  searchInput.addEventListener("input", renderImages);
  galleryDialog.querySelector("[data-close-image-gallery]").addEventListener(
    "click",
    () => galleryDialog.close(),
  );
  galleryDialog.addEventListener("click", (event) => {
    if (event.target === galleryDialog) galleryDialog.close();
  });
  uploadForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submitButton = uploadForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    uploadStatus.textContent = "Uploading image…";
    try {
      const response = await fetch("/admin/media/upload", {
        method: "POST",
        body: new FormData(uploadForm),
        headers: { Accept: "application/json" },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Image upload failed.");
      galleryImages.unshift(result.image);
      chooseImage(result.image);
      uploadForm.reset();
    } catch (error) {
      uploadStatus.textContent = error.message;
    } finally {
      submitButton.disabled = false;
    }
  });
}

const gallerySearch = document.querySelector("[data-gallery-search]");

if (gallerySearch) {
  const galleryCards = [...document.querySelectorAll("[data-gallery-item]")];
  const emptyState = document.querySelector("[data-gallery-empty]");
  gallerySearch.addEventListener("input", () => {
    const search = gallerySearch.value.trim().toLocaleLowerCase();
    let visibleCount = 0;
    galleryCards.forEach((card) => {
      const visible = card.dataset.imageName.includes(search);
      card.hidden = !visible;
      if (visible) visibleCount += 1;
    });
    emptyState.hidden = visibleCount > 0;
  });
  document.querySelectorAll("[data-copy-image]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copyImage);
        button.textContent = "Copied";
      } catch {
        button.textContent = button.dataset.copyImage;
      }
    });
  });
}

const formBuilder = document.querySelector("[data-form-builder]");

if (formBuilder) {
  const sectionsContainer = formBuilder.querySelector("[data-builder-sections]");
  const definitionInput = formBuilder.querySelector("[data-form-definition]");
  const makeKey = (prefix) =>
    `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const makeLabel = (title, control) => {
    const label = document.createElement("label");
    label.append(title, control);
    return label;
  };

  const addField = (fieldsContainer, field = {}) => {
    const article = document.createElement("article");
    article.className = "builder-field";
    article.dataset.builderField = "";

    const header = document.createElement("div");
    header.className = "builder-field-heading";
    const heading = document.createElement("strong");
    heading.textContent = "Form field";
    const remove = document.createElement("button");
    remove.className = "icon-delete";
    remove.type = "button";
    remove.dataset.removeField = "";
    remove.setAttribute("aria-label", "Remove field");
    remove.textContent = "×";
    header.append(heading, remove);

    const grid = document.createElement("div");
    grid.className = "builder-field-grid";
    const labelInput = document.createElement("input");
    labelInput.dataset.fieldLabel = "";
    labelInput.maxLength = 120;
    labelInput.required = true;
    labelInput.value = field.label || "";
    grid.append(makeLabel("Question / label", labelInput));

    const keyInput = document.createElement("input");
    keyInput.dataset.fieldKey = "";
    keyInput.pattern = "[a-z][a-z0-9_]{1,39}";
    keyInput.maxLength = 40;
    keyInput.required = true;
    keyInput.value = field.key || makeKey("field");
    grid.append(makeLabel("Field key", keyInput));

    const typeInput = document.createElement("select");
    typeInput.dataset.fieldType = "";
    [
      ["text", "Short text"],
      ["email", "Email"],
      ["tel", "Phone"],
      ["textarea", "Long text"],
      ["select", "Dropdown"],
    ].forEach(([value, title]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = title;
      option.selected = field.type === value || (!field.type && value === "text");
      typeInput.append(option);
    });
    grid.append(makeLabel("Answer type", typeInput));

    const requiredLabel = document.createElement("label");
    requiredLabel.className = "builder-required";
    const requiredInput = document.createElement("input");
    requiredInput.type = "checkbox";
    requiredInput.dataset.fieldRequired = "";
    requiredInput.checked = field.required === true;
    const requiredText = document.createElement("span");
    requiredText.textContent = "Required information";
    requiredLabel.append(requiredInput, requiredText);
    grid.append(requiredLabel);

    const optionsLabel = document.createElement("label");
    optionsLabel.className = "builder-options";
    optionsLabel.dataset.fieldOptions = "";
    optionsLabel.append("Dropdown options (one per line)");
    const optionsInput = document.createElement("textarea");
    optionsInput.dataset.fieldOptionValues = "";
    optionsInput.rows = 3;
    optionsInput.value = (field.options || []).join("\n");
    optionsLabel.append(optionsInput);
    optionsLabel.hidden = typeInput.value !== "select";
    grid.append(optionsLabel);

    article.append(header, grid);
    fieldsContainer.append(article);
  };

  const addSection = (section = {}) => {
    const wrapper = document.createElement("section");
    wrapper.className = "builder-section";
    wrapper.dataset.builderSection = "";
    wrapper.dataset.sectionId = section.id || makeKey("section");

    const header = document.createElement("div");
    header.className = "builder-section-header";
    const titleInput = document.createElement("input");
    titleInput.dataset.sectionTitle = "";
    titleInput.maxLength = 120;
    titleInput.required = true;
    titleInput.value = section.title || "";
    header.append(makeLabel("Section title", titleInput));

    const removeSection = document.createElement("button");
    removeSection.className = "button button-danger";
    removeSection.type = "button";
    removeSection.dataset.removeSection = "";
    removeSection.textContent = "Remove section";
    header.append(removeSection);

    const fields = document.createElement("div");
    fields.className = "builder-fields";
    fields.dataset.builderFields = "";
    (section.fields || []).forEach((field) => addField(fields, field));

    const addQuestion = document.createElement("button");
    addQuestion.className = "button button-outline builder-add-field";
    addQuestion.type = "button";
    addQuestion.dataset.addField = "";
    addQuestion.append("Add a question ", document.createTextNode("＋"));

    wrapper.append(header, fields, addQuestion);
    sectionsContainer.append(wrapper);
  };

  const syncDefinition = () => {
    const definition = {
      sections: [...sectionsContainer.querySelectorAll("[data-builder-section]")].map(
        (section) => ({
          id: section.dataset.sectionId,
          title: section.querySelector("[data-section-title]").value.trim(),
          fields: [...section.querySelectorAll("[data-builder-field]")].map((field) => {
            const type = field.querySelector("[data-field-type]").value;
            const normalized = {
              key: field.querySelector("[data-field-key]").value.trim(),
              label: field.querySelector("[data-field-label]").value.trim(),
              type,
              required: field.querySelector("[data-field-required]").checked,
            };
            if (type === "select") {
              normalized.options = field
                .querySelector("[data-field-option-values]")
                .value.split(/\r?\n/)
                .map((option) => option.trim())
                .filter(Boolean);
            }
            return normalized;
          }),
        }),
      ),
    };
    definitionInput.value = JSON.stringify(definition);
  };

  formBuilder.addEventListener("input", syncDefinition);
  formBuilder.addEventListener("change", (event) => {
    if (event.target.matches("[data-field-type]")) {
      const options = event.target
        .closest("[data-builder-field]")
        .querySelector("[data-field-options]");
      options.hidden = event.target.value !== "select";
    }
    syncDefinition();
  });
  formBuilder.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.matches("[data-add-section]")) {
      addSection();
    } else if (button.matches("[data-add-field]")) {
      addField(button.closest("[data-builder-section]").querySelector("[data-builder-fields]"));
    } else if (button.matches("[data-remove-field]")) {
      button.closest("[data-builder-field]").remove();
    } else if (button.matches("[data-remove-section]")) {
      button.closest("[data-builder-section]").remove();
    } else {
      return;
    }
    syncDefinition();
  });
  formBuilder.addEventListener("submit", syncDefinition);
}

const carousel = document.querySelector("[data-home-carousel]");

if (carousel) {
  const slides = [...carousel.querySelectorAll("[data-slide-index]")];
  const dots = [...carousel.querySelectorAll("[data-carousel-dot]")];
  const pauseButton = carousel.querySelector("[data-carousel-pause]");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let activeIndex = 0;
  let intervalId;
  let manuallyPaused = false;

  const showSlide = (index) => {
    activeIndex = (index + slides.length) % slides.length;
    carousel.classList.toggle(
      "showing-poster",
      slides[activeIndex].classList.contains("fit-contain"),
    );
    slides.forEach((slide, slideIndex) => {
      const active = slideIndex === activeIndex;
      slide.hidden = !active;
      slide.classList.toggle("is-active", active);
    });
    dots.forEach((dot, dotIndex) => {
      const active = dotIndex === activeIndex;
      dot.classList.toggle("is-active", active);
      dot.setAttribute("aria-current", String(active));
    });
  };

  const stopTimer = () => {
    window.clearInterval(intervalId);
    intervalId = undefined;
  };

  const startTimer = () => {
    stopTimer();
    if (!manuallyPaused && !reducedMotion.matches && !document.hidden && slides.length > 1) {
      intervalId = window.setInterval(() => showSlide(activeIndex + 1), 6000);
    }
  };

  carousel.querySelector("[data-carousel-prev]")?.addEventListener("click", () => {
    showSlide(activeIndex - 1);
    startTimer();
  });
  carousel.querySelector("[data-carousel-next]")?.addEventListener("click", () => {
    showSlide(activeIndex + 1);
    startTimer();
  });
  dots.forEach((dot) => {
    dot.addEventListener("click", () => {
      showSlide(Number(dot.dataset.carouselDot));
      startTimer();
    });
  });
  pauseButton?.addEventListener("click", () => {
    manuallyPaused = !manuallyPaused;
    pauseButton.setAttribute("aria-pressed", String(manuallyPaused));
    pauseButton.setAttribute(
      "aria-label",
      manuallyPaused
        ? pauseButton.dataset.resumeLabel
        : pauseButton.dataset.pauseLabel,
    );
    pauseButton.querySelector("span").textContent = manuallyPaused ? "▶" : "Ⅱ";
    startTimer();
  });

  if (pauseButton) {
    pauseButton.dataset.pauseLabel = pauseButton.getAttribute("aria-label");
    pauseButton.dataset.resumeLabel = carousel.dataset.resumeLabel;
  }
  carousel.addEventListener("mouseenter", stopTimer);
  carousel.addEventListener("mouseleave", startTimer);
  carousel.addEventListener("focusin", stopTimer);
  carousel.addEventListener("focusout", (event) => {
    if (!carousel.contains(event.relatedTarget)) startTimer();
  });
  document.addEventListener("visibilitychange", startTimer);
  reducedMotion.addEventListener("change", startTimer);
  startTimer();
}
