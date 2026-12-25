import 'dart:async';
import 'package:auto_route/auto_route.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_hooks/flutter_hooks.dart' hide Store;
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/data/store.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/exact_filter.model.dart' show ExactFilterSet;
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/domain/models/tag.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/exact_filter.service.dart' show FilterSuggestion;
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/asset_groups.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:immich_mobile/presentation/pages/search/paginated_search.provider.dart';
import 'package:immich_mobile/presentation/widgets/bottom_sheet/general_bottom_sheet.widget.dart';
import 'package:immich_mobile/presentation/widgets/navigation/floating_tab_bar.widget.dart';
import 'package:immich_mobile/presentation/widgets/search/quick_date_picker.dart';
import 'package:immich_mobile/presentation/widgets/search/search_filter_suggestions.widget.dart';
import 'package:immich_mobile/presentation/widgets/search/search_term_chips.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/floating_surface.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/focus_edge.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/grained_border.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/search/search_input_focus.provider.dart';
import 'package:immich_mobile/providers/server_info.provider.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:immich_mobile/widgets/common/feature_check.dart';
import 'package:immich_mobile/widgets/common/search_field.dart';
import 'package:immich_mobile/widgets/common/tag_picker.dart';
import 'package:immich_mobile/widgets/search/search_filter/camera_picker.dart';
import 'package:immich_mobile/widgets/search/search_filter/display_option_picker.dart';
import 'package:immich_mobile/widgets/search/search_filter/filter_bottom_sheet_scaffold.dart';
import 'package:immich_mobile/widgets/search/search_filter/location_picker.dart';
import 'package:immich_mobile/widgets/search/search_filter/media_type_picker.dart';
import 'package:immich_mobile/widgets/search/search_filter/people_picker.dart';
import 'package:immich_mobile/widgets/search/search_filter/search_filter_chip.dart';
import 'package:immich_mobile/widgets/search/search_filter/search_filter_utils.dart';
import 'package:immich_mobile/widgets/search/search_filter/star_rating_picker.dart';

@RoutePage()
class SearchPage extends HookConsumerWidget {
  const SearchPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final serverFeatures = ref.watch(serverInfoProvider.select((v) => v.serverFeatures));
    // Stays null until the user picks a type, so the default follows the server features once they are loaded
    final selectedTextSearchType = useState<TextSearchType?>(null);
    final textSearchType =
        selectedTextSearchType.value ?? (serverFeatures.smartSearch ? TextSearchType.context : TextSearchType.filename);
    final searchHintText = switch (textSearchType) {
      TextSearchType.context => context.t.sunrise_on_the_beach,
      TextSearchType.filename => context.t.file_name_or_extension,
      TextSearchType.description => context.t.search_by_description_example,
      TextSearchType.ocr => context.t.search_by_ocr_example,
    };
    final textSearchController = useTextEditingController();
    final typed = useValueListenable(textSearchController).text;
    final searchFocus = ref.watch(searchInputFocusProvider);
    final isTyping = useListenableSelector(searchFocus, () => searchFocus.hasFocus);
    final filter = useState<SearchFilter>(
      SearchFilter(
        people: {},
        location: const SearchLocationFilter(),
        camera: const SearchCameraFilter(),
        date: const SearchDateFilter(),
        display: const SearchDisplayFilters(isNotInAlbum: false, isArchive: false, isFavorite: false),
        rating: const SearchRatingFilter(),
        mediaType: AssetType.other,
        language: "${context.locale.languageCode}-${context.locale.countryCode}",
        tags: {},
      ),
    );

    final dateInputFilter = useState<DateFilterInputModel?>(null);

    final peopleCurrentFilterWidget = useState<Widget?>(null);
    final dateRangeCurrentFilterWidget = useState<Widget?>(null);
    final cameraCurrentFilterWidget = useState<Widget?>(null);
    final locationCurrentFilterWidget = useState<Widget?>(null);
    final tagCurrentFilterWidget = useState<Widget?>(null);
    final mediaTypeCurrentFilterWidget = useState<Widget?>(null);
    final ratingCurrentFilterWidget = useState<Widget?>(null);
    final displayOptionCurrentFilterWidget = useState<Widget?>(null);

    final terms = filter.value.isEmpty
        ? const <SearchTerm>[]
        : ref.watch(paginatedSearchProvider.select((state) => state.terms));
    final userPreferences = ref.watch(Store.userMetadata.preferences()).valueOrNull;

    void search(SearchFilter f) {
      if (f == filter.value) {
        return;
      }

      filter.value = f;

      ref.read(paginatedSearchProvider.notifier).clear();

      if (!f.isEmpty) {
        unawaited(ref.read(paginatedSearchProvider.notifier).search(f));
      }
    }

    void loadMoreSearchResults() {
      unawaited(ref.read(paginatedSearchProvider.notifier).search(filter.value));
    }

    void applyPreFilter(SearchFilter preFilter) {
      if (!context.mounted) {
        return;
      }

      textSearchController.clear();
      peopleCurrentFilterWidget.value = null;
      dateRangeCurrentFilterWidget.value = null;
      cameraCurrentFilterWidget.value = null;
      mediaTypeCurrentFilterWidget.value = null;
      ratingCurrentFilterWidget.value = null;
      displayOptionCurrentFilterWidget.value = null;
      locationCurrentFilterWidget.value = preFilter.location.city != null
          ? Text(preFilter.location.city!, style: context.textTheme.labelLarge)
          : null;
      final tagLabel = (preFilter.tags ?? const <Tag>{}).map((tag) => tag.value).join(', ');
      tagCurrentFilterWidget.value = tagLabel.isNotEmpty ? Text(tagLabel, style: context.textTheme.labelLarge) : null;
      search(preFilter);
    }

    // TODO: Use ref.listen with `fireImmediately` in the new riverpod version.
    final preFilter = ref.watch(searchPreFilterProvider);
    useEffect(() {
      if (preFilter == null) {
        return null;
      }

      unawaited(Future.microtask(() => applyPreFilter(preFilter)));

      return null;
    }, [preFilter]);

    void showPeoplePicker() {
      var people = filter.value.people;

      void handleOnSelect(Set<Person> value) {
        people = value;
      }

      void handleClear() {
        peopleCurrentFilterWidget.value = null;
        search(filter.value.copyWith(people: {}));
      }

      void handleApply() {
        final label = people.map((e) => e.name != '' ? e.name : context.t.no_name).join(', ');
        peopleCurrentFilterWidget.value = label.isNotEmpty ? Text(label, style: context.textTheme.labelLarge) : null;
        search(filter.value.copyWith(people: people));
      }

      unawaited(
        showFilterBottomSheet(
          context: context,
          isScrollControlled: true,
          child: FractionallySizedBox(
            heightFactor: 0.8,
            child: FilterBottomSheetScaffold(
              title: context.t.search_filter_people_title,
              expanded: true,
              onSearch: handleApply,
              onClear: handleClear,
              child: PeoplePicker(onSelect: handleOnSelect, initialSelection: filter.value.people),
            ),
          ),
        ),
      );
    }

    void showTagPicker() {
      var tags = filter.value.tags ?? const <Tag>{};

      void handleOnSelect(Iterable<Tag> value) {
        tags = value.toSet();
      }

      void handleClear() {
        tagCurrentFilterWidget.value = null;
        search(filter.value.copyWith(tags: const {}));
      }

      void handleApply() {
        final label = tags.map((tag) => tag.value).join(', ');
        tagCurrentFilterWidget.value = label.isNotEmpty ? Text(label, style: context.textTheme.labelLarge) : null;
        search(filter.value.copyWith(tags: tags));
      }

      unawaited(
        showFilterBottomSheet(
          context: context,
          isScrollControlled: true,
          child: FractionallySizedBox(
            heightFactor: 0.8,
            child: FilterBottomSheetScaffold(
              title: context.t.search_filter_tags_title,
              expanded: true,
              onSearch: handleApply,
              onClear: handleClear,
              child: TagPicker(
                onSelectExistingTag: handleOnSelect,
                initialSelection: tags.map((tag) => tag.id).toSet(),
              ),
            ),
          ),
        ),
      );
    }

    void showLocationPicker() {
      var location = filter.value.location;

      void handleOnSelect(Map<String, String?> value) {
        location = SearchLocationFilter(country: value['country'], city: value['city'], state: value['state']);
      }

      void handleClear() {
        locationCurrentFilterWidget.value = null;
        search(filter.value.copyWith(location: const SearchLocationFilter()));
      }

      void handleApply() {
        final locationText = [
          if (location.country != null) location.country!,
          if (location.state != null) location.state!,
          if (location.city != null) location.city!,
        ];
        locationCurrentFilterWidget.value = locationText.isNotEmpty
            ? Text(locationText.join(', '), style: context.textTheme.labelLarge)
            : null;
        search(filter.value.copyWith(location: location));
      }

      unawaited(
        showFilterBottomSheet(
          context: context,
          isScrollControlled: true,
          isDismissible: true,
          child: FilterBottomSheetScaffold(
            title: context.t.search_filter_location_title,
            onSearch: handleApply,
            onClear: handleClear,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 16.0),
              child: Container(
                padding: EdgeInsets.only(bottom: context.viewInsets.bottom),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16.0),
                  child: LocationPicker(onSelected: handleOnSelect, filter: filter.value.location),
                ),
              ),
            ),
          ),
        ),
      );
    }

    void showCameraPicker() {
      var camera = filter.value.camera;

      void handleOnSelect(Map<String, String?> value) {
        camera = SearchCameraFilter(make: value['make'], model: value['model']);
      }

      void handleClear() {
        cameraCurrentFilterWidget.value = null;
        search(filter.value.copyWith(camera: const SearchCameraFilter()));
      }

      void handleApply() {
        final make = camera.make ?? '';
        final model = camera.model ?? '';
        cameraCurrentFilterWidget.value = (make.isNotEmpty || model.isNotEmpty)
            ? Text('$make $model', style: context.textTheme.labelLarge)
            : null;
        search(filter.value.copyWith(camera: camera));
      }

      unawaited(
        showFilterBottomSheet(
          context: context,
          isScrollControlled: true,
          isDismissible: true,
          child: FilterBottomSheetScaffold(
            title: context.t.search_filter_camera_title,
            onSearch: handleApply,
            onClear: handleClear,
            child: Padding(
              padding: const EdgeInsets.all(16.0),
              child: CameraPicker(onSelect: handleOnSelect, filter: filter.value.camera),
            ),
          ),
        ),
      );
    }

    void datePicked(DateFilterInputModel? selectedDate) {
      dateInputFilter.value = selectedDate;
      if (selectedDate == null) {
        dateRangeCurrentFilterWidget.value = null;
        search(filter.value.copyWith(date: const SearchDateFilter()));
        return;
      }

      final date = selectedDate.asDateTimeRange();
      dateRangeCurrentFilterWidget.value = Text(
        selectedDate.asHumanReadable(context),
        style: context.textTheme.labelLarge,
      );
      search(
        filter.value.copyWith(
          date: SearchDateFilter(
            takenAfter: date.start,
            takenBefore: date.end.add(const Duration(hours: 23, minutes: 59, seconds: 59)),
          ),
        ),
      );
    }

    Future<void> showDatePicker() async {
      final firstDate = DateTime(1900);
      final lastDate = DateTime.now();

      var dateRange = DateTimeRange(
        start: filter.value.date.takenAfter ?? lastDate,
        end: filter.value.date.takenBefore ?? lastDate,
      );

      // datePicked() may increase the date, this will make the date picker fail an assertion
      // Fixup the end date to be at most now.
      if (dateRange.end.isAfter(lastDate)) {
        dateRange = DateTimeRange(start: dateRange.start, end: lastDate);
      }

      final date = await showDateRangePicker(
        context: context,
        firstDate: firstDate,
        lastDate: lastDate,
        currentDate: DateTime.now(),
        initialDateRange: dateRange,
        helpText: context.t.search_filter_date_title,
        cancelText: context.t.cancel,
        confirmText: context.t.select,
        saveText: context.t.save,
        errorFormatText: context.t.invalid_date_format,
        errorInvalidText: context.t.invalid_date,
        fieldStartHintText: context.t.start_date,
        fieldEndHintText: context.t.end_date,
        initialEntryMode: DatePickerEntryMode.calendar,
        keyboardType: TextInputType.text,
      );

      if (date == null) {
        datePicked(null);
      } else {
        datePicked(CustomDateFilter.fromRange(date));
      }
    }

    void showQuickDatePicker() {
      unawaited(
        showFilterBottomSheet(
          context: context,
          child: FilterBottomSheetScaffold(
            title: context.t.pick_date_range,
            expanded: true,
            onClear: () => datePicked(null),
            child: QuickDatePicker(
              currentInput: dateInputFilter.value,
              onRequestPicker: () {
                ContextHelper(context).pop();
                unawaited(showDatePicker());
              },
              onSelect: (date) {
                ContextHelper(context).pop();
                datePicked(date);
              },
            ),
          ),
        ),
      );
    }

    // MEDIA PICKER
    void showMediaTypePicker() {
      var mediaType = filter.value.mediaType;

      void handleOnSelected(AssetType assetType) {
        mediaType = assetType;
      }

      void handleClear() {
        mediaTypeCurrentFilterWidget.value = null;
        search(filter.value.copyWith(mediaType: AssetType.other));
      }

      void handleApply() {
        mediaTypeCurrentFilterWidget.value = mediaType != AssetType.other
            ? Text(
                mediaType == AssetType.image ? context.t.image : context.t.video,
                style: context.textTheme.labelLarge,
              )
            : null;
        search(filter.value.copyWith(mediaType: mediaType));
      }

      unawaited(
        showFilterBottomSheet(
          context: context,
          child: FilterBottomSheetScaffold(
            title: context.t.search_filter_media_type_title,
            onSearch: handleApply,
            onClear: handleClear,
            child: MediaTypePicker(onSelect: handleOnSelected, filter: filter.value.mediaType),
          ),
        ),
      );
    }

    // STAR RATING PICKER
    void showStarRatingPicker() {
      var rating = filter.value.rating;

      void handleOnSelected(SearchRatingFilter value) {
        rating = value;
      }

      void handleClear() {
        ratingCurrentFilterWidget.value = null;
        search(filter.value.copyWith(rating: const SearchRatingFilter()));
      }

      void handleApply() {
        ratingCurrentFilterWidget.value = rating.rating.isSome
            ? Text(context.t.rating_count(count: rating.rating.unwrapOrNull ?? 0), style: context.textTheme.labelLarge)
            : null;
        search(filter.value.copyWith(rating: rating));
      }

      unawaited(
        showFilterBottomSheet(
          context: context,
          isScrollControlled: true,
          child: FilterBottomSheetScaffold(
            title: context.t.rating,
            onSearch: handleApply,
            onClear: handleClear,
            child: StarRatingPicker(onSelect: handleOnSelected, filter: filter.value.rating),
          ),
        ),
      );
    }

    // DISPLAY OPTION
    void showDisplayOptionPicker() {
      var display = filter.value.display;

      void handleOnSelect(Map<DisplayOption, bool> value) {
        display = display.copyWith(
          isNotInAlbum: value[DisplayOption.notInAlbum] ?? display.isNotInAlbum,
          isArchive: value[DisplayOption.archive] ?? display.isArchive,
          isFavorite: value[DisplayOption.favorite] ?? display.isFavorite,
        );
      }

      void handleClear() {
        displayOptionCurrentFilterWidget.value = null;
        search(
          filter.value.copyWith(
            display: const SearchDisplayFilters(isNotInAlbum: false, isArchive: false, isFavorite: false),
          ),
        );
      }

      void handleApply() {
        final filterText = [
          if (display.isNotInAlbum) context.t.search_filter_display_option_not_in_album,
          if (display.isArchive) context.t.archive,
          if (display.isFavorite) context.t.favorite,
        ];
        displayOptionCurrentFilterWidget.value = filterText.isNotEmpty
            ? Text(filterText.join(', '), style: context.textTheme.labelLarge)
            : null;
        search(filter.value.copyWith(display: display));
      }

      unawaited(
        showFilterBottomSheet(
          context: context,
          child: FilterBottomSheetScaffold(
            title: context.t.display_options,
            onSearch: handleApply,
            onClear: handleClear,
            child: DisplayOptionPicker(onSelect: handleOnSelect, filter: filter.value.display),
          ),
        ),
      );
    }

    SearchFilter withText(String value) => switch (textSearchType) {
      TextSearchType.context => filter.value.copyWith(
        filename: '',
        context: value,
        dismissedTerms: const {},
        description: '',
        ocr: '',
      ),
      TextSearchType.filename => filter.value.copyWith(filename: value, context: '', description: '', ocr: ''),
      TextSearchType.description => filter.value.copyWith(filename: '', context: '', description: value, ocr: ''),
      TextSearchType.ocr => filter.value.copyWith(filename: '', context: '', description: '', ocr: value),
    };

    void handleTextSubmitted(String value) => search(withText(value));

    void handleTextChanged(String value) {
      if (value.trim().isEmpty && filter.value.hasWords && filter.value.assetId == null) {
        search(withText(''));
      }
    }

    void applySuggestion(FilterSuggestion suggestion) {
      final leftover = suggestion.leftover;
      final keepsWords = filter.value.assetId != null || leftover == filter.value.context;
      final searched = keepsWords ? filter.value : withText(leftover);
      textSearchController.text = leftover;
      searchFocus.unfocus();
      search(searched.copyWith(exact: filter.value.exact.adding(suggestion.filter)));
    }

    IconData getSearchPrefixIcon() => switch (textSearchType) {
      TextSearchType.context => Icons.image_search_rounded,
      TextSearchType.filename => Icons.abc_rounded,
      TextSearchType.description => Icons.text_snippet_outlined,
      TextSearchType.ocr => Icons.document_scanner_outlined,
    };

    // The photos go up behind the search box, which the filters start below.
    final header = SafeArea(
      left: false,
      right: false,
      bottom: false,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SizedBox(height: 4),
          SizedBox(
            height: 40,
            child: ListView(
              // Kept in the page's storage, as the row moves between the empty page and the results.
              key: const PageStorageKey('search_filter_chip_list'),
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: kFloatingSurfaceMargin),
              children: [
                SearchFilterChip(
                  icon: Icons.people_alt_outlined,
                  onTap: showPeoplePicker,
                  label: context.t.people,
                  currentFilter: peopleCurrentFilterWidget.value,
                ),
                SearchFilterChip(
                  icon: Icons.location_on_outlined,
                  onTap: showLocationPicker,
                  label: context.t.search_filter_location,
                  currentFilter: locationCurrentFilterWidget.value,
                ),
                if (userPreferences?.tagsEnabled ?? false)
                  SearchFilterChip(
                    icon: Icons.sell_outlined,
                    onTap: showTagPicker,
                    label: context.t.tags,
                    currentFilter: tagCurrentFilterWidget.value,
                  ),
                SearchFilterChip(
                  icon: Icons.camera_alt_outlined,
                  onTap: showCameraPicker,
                  label: context.t.camera,
                  currentFilter: cameraCurrentFilterWidget.value,
                ),
                SearchFilterChip(
                  icon: Icons.date_range_outlined,
                  onTap: showQuickDatePicker,
                  label: context.t.search_filter_date,
                  currentFilter: dateRangeCurrentFilterWidget.value,
                ),
                SearchFilterChip(
                  key: const Key('media_type_chip'),
                  icon: Icons.video_collection_outlined,
                  onTap: showMediaTypePicker,
                  label: context.t.search_filter_media_type,
                  currentFilter: mediaTypeCurrentFilterWidget.value,
                ),
                if (userPreferences?.ratingsEnabled ?? false)
                  SearchFilterChip(
                    icon: Icons.star_outline_rounded,
                    onTap: showStarRatingPicker,
                    label: context.t.search_filter_star_rating,
                    currentFilter: ratingCurrentFilterWidget.value,
                  ),
                SearchFilterChip(
                  icon: Icons.display_settings_outlined,
                  onTap: showDisplayOptionPicker,
                  label: context.t.search_filter_display_options,
                  currentFilter: displayOptionCurrentFilterWidget.value,
                ),
              ],
            ),
          ),
          if (terms.isNotEmpty || filter.value.exact.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: SearchTermChips(
                filters: filter.value.exact,
                onFilterRemoved: (removed) =>
                    search(filter.value.copyWith(exact: filter.value.exact.where((other) => other != removed).toSet())),
                terms: terms,
                unmatched: ref.watch(paginatedSearchProvider.select((state) => state.unmatchedTerms)),
                onRemoved: (term) =>
                    search(filter.value.copyWith(dismissedTerms: {...filter.value.dismissedTerms, term.words})),
              ),
            ),
          const SizedBox(height: 4),
        ],
      ),
    );

    final showsSuggestions = isTyping && (typed.trim().isNotEmpty || !filter.value.isEmpty);

    return PopScope(
      canPop: !showsSuggestions,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) {
          searchFocus.unfocus();
        }
      },
      child: Scaffold(
        resizeToAvoidBottomInset: false,
        extendBodyBehindAppBar: true,
        appBar: AppBar(
          automaticallyImplyLeading: true,
          // Clear, but still the page's colour, which is what picks dark or light status bar icons.
          backgroundColor: context.colorScheme.surface.withValues(alpha: 0),
          surfaceTintColor: Colors.transparent,
          scrolledUnderElevation: 0,
          titleSpacing: kFloatingSurfaceMargin,
          title: SizedBox(
            height: 48,
            child: FocusEdge(
              child: FloatingSurface(
                child: Row(
                  children: [
                    Expanded(
                      child: SearchField(
                        hintText: searchHintText,
                        key: const Key('search_text_field'),
                        controller: textSearchController,
                        contentPadding: filter.value.assetId != null
                            ? const EdgeInsets.only(left: 24)
                            : const EdgeInsets.all(8),
                        prefixIcon: filter.value.assetId != null
                            ? null
                            : Icon(getSearchPrefixIcon(), color: context.colorScheme.primary),
                        onChanged: handleTextChanged,
                        onSubmitted: handleTextSubmitted,
                        focusNode: searchFocus,
                        outlined: false,
                      ),
                    ),
                    MenuAnchor(
                      style: MenuStyle(
                        elevation: const WidgetStatePropertyAll(1),
                        shape: WidgetStateProperty.all(
                          context.grained(
                            const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(24))),
                          ),
                        ),
                        padding: const WidgetStatePropertyAll(EdgeInsets.all(4)),
                      ),
                      builder: (BuildContext context, MenuController controller, Widget? child) {
                        return IconButton(
                          onPressed: () {
                            if (controller.isOpen) {
                              controller.close();
                            } else {
                              controller.open();
                            }
                          },
                          icon: const Icon(Icons.more_vert_rounded),
                          tooltip: context.t.show_text_search_menu,
                        );
                      },
                      menuChildren: [
                        FeatureCheck(
                          feature: (features) => features.smartSearch,
                          child: MenuItemButton(
                            child: ListTile(
                              leading: const Icon(Icons.image_search_rounded),
                              title: Text(
                                context.t.search_by_context,
                                style: context.textTheme.bodyLarge?.copyWith(
                                  fontWeight: FontWeight.w500,
                                  color: textSearchType == TextSearchType.context ? context.colorScheme.primary : null,
                                ),
                              ),
                              selectedColor: context.colorScheme.primary,
                              selected: textSearchType == TextSearchType.context,
                            ),
                            onPressed: () {
                              selectedTextSearchType.value = TextSearchType.context;
                            },
                          ),
                        ),
                        MenuItemButton(
                          child: ListTile(
                            leading: const Icon(Icons.abc_rounded),
                            title: Text(
                              context.t.search_filter_filename,
                              style: context.textTheme.bodyLarge?.copyWith(
                                fontWeight: FontWeight.w500,
                                color: textSearchType == TextSearchType.filename ? context.colorScheme.primary : null,
                              ),
                            ),
                            selectedColor: context.colorScheme.primary,
                            selected: textSearchType == TextSearchType.filename,
                          ),
                          onPressed: () {
                            selectedTextSearchType.value = TextSearchType.filename;
                          },
                        ),
                        MenuItemButton(
                          child: ListTile(
                            leading: const Icon(Icons.text_snippet_outlined),
                            title: Text(
                              context.t.search_by_description,
                              style: context.textTheme.bodyLarge?.copyWith(
                                fontWeight: FontWeight.w500,
                                color: textSearchType == TextSearchType.description
                                    ? context.colorScheme.primary
                                    : null,
                              ),
                            ),
                            selectedColor: context.colorScheme.primary,
                            selected: textSearchType == TextSearchType.description,
                          ),
                          onPressed: () {
                            selectedTextSearchType.value = TextSearchType.description;
                          },
                        ),
                        FeatureCheck(
                          feature: (features) => features.ocr,
                          child: MenuItemButton(
                            child: ListTile(
                              leading: const Icon(Icons.document_scanner_outlined),
                              title: Text(
                                context.t.search_by_ocr,
                                style: context.textTheme.bodyLarge?.copyWith(
                                  fontWeight: FontWeight.w500,
                                  color: textSearchType == TextSearchType.ocr ? context.colorScheme.primary : null,
                                ),
                              ),
                              selectedColor: context.colorScheme.primary,
                              selected: textSearchType == TextSearchType.ocr,
                            ),
                            onPressed: () {
                              selectedTextSearchType.value = TextSearchType.ocr;
                            },
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(width: 4),
                  ],
                ),
              ),
            ),
          ),
        ),
        body: Stack(
          fit: StackFit.expand,
          children: [
            if (filter.value.isEmpty)
              CustomScrollView(
                slivers: [
                  SliverToBoxAdapter(child: header),
                  SliverToBoxAdapter(child: _EmptySearch(onFilterTapped: applySuggestion)),
                  const SliverBottomPadding(),
                ],
              )
            else
              _SearchResultGrid(header: header, onScrollEnd: loadMoreSearchResults),
            if (showsSuggestions)
              SearchFilterSuggestions(
                text: typed,
                applied: filter.value.exact,
                searchIcon: getSearchPrefixIcon(),
                onTapped: applySuggestion,
                onSearch: () {
                  searchFocus.unfocus();
                  handleTextSubmitted(typed);
                },
                onDismissed: searchFocus.unfocus,
              ),
          ],
        ),
      ),
    );
  }
}

class _SearchResultGrid extends ConsumerWidget {
  /// Scrolls away with the photos, and comes back on the way up.
  final Widget header;
  final VoidCallback onScrollEnd;

  const _SearchResultGrid({required this.header, required this.onScrollEnd});

  bool _onScrollUpdateNotification(ScrollNotification notification) {
    final metrics = notification.metrics;

    if (metrics.axis != Axis.vertical) {
      return false;
    }

    final isBottomSheet = notification.context?.findAncestorWidgetOfExactType<DraggableScrollableSheet>() != null;
    final remaining = metrics.maxScrollExtent - metrics.pixels;

    if (remaining < metrics.viewportDimension && !isBottomSheet) {
      onScrollEnd();
    }

    return false;
  }

  Widget? _bottomWidget(BuildContext context, {required bool isLoading, required bool hasMore}) {
    if (isLoading) {
      return const SliverFillRemaining(
        hasScrollBody: false,
        child: Padding(
          padding: EdgeInsets.all(32),
          child: Center(child: CircularProgressIndicator()),
        ),
      );
    }

    if (hasMore) {
      return null;
    }

    return SliverToBoxAdapter(
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 32),
        child: Center(
          child: Text(
            context.t.search_no_more_result,
            style: context.textTheme.bodyMedium?.copyWith(color: context.colorScheme.onSurfaceVariant),
          ),
        ),
      ),
    );
  }

  static TimelineService _timelineOf(
    Ref ref,
    List<BaseAsset> Function(AssetGroups groups) assetsOf,
    List<Bucket> Function(SearchState state) bucketsOf,
  ) {
    final service = ref
        .watch(timelineFactoryProvider)
        .fromAssetStream(
          () => assetsOf(ref.read(paginatedSearchProvider).groups),
          () => bucketsOf(ref.read(paginatedSearchProvider)),
          ref.read(paginatedSearchProvider.notifier).groups,
          TimelineOrigin.search,
        );
    ref.onDispose(service.dispose);
    return service;
  }

  static List<Bucket> _undivided(int assetCount) => [if (assetCount > 0) Bucket(assetCount: assetCount)];

  static String _titleOf(BuildContext context, SearchHeading heading) => switch (heading) {
    SearchHeading.bestMatches => context.t.search_best_matches,
    SearchHeading.noStrongMatches => context.t.search_no_strong_matches,
    SearchHeading.lessRelevant => context.t.search_less_relevant,
  };

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final titles = {for (final heading in SearchHeading.values) heading: _titleOf(context, heading)};
    final hasAssets = ref.watch(paginatedSearchProvider.select((s) => s.groups.covers.isNotEmpty));
    final isLoading = ref.watch(paginatedSearchProvider.select((s) => s.isLoading));
    final hasMore = ref.watch(paginatedSearchProvider.select((s) => s.hasMore));

    if (!hasAssets && !isLoading) {
      return CustomScrollView(
        slivers: [
          SliverToBoxAdapter(child: header),
          const _SearchNoResults(),
        ],
      );
    }

    return NotificationListener<ScrollUpdateNotification>(
      onNotification: _onScrollUpdateNotification,
      child: ProviderScope(
        overrides: [
          timelineServiceProvider.overrideWith((ref) {
            return _timelineOf(
              ref,
              (groups) => groups.covers,
              (state) => state.sections.isEmpty
                  ? _undivided(state.groups.covers.length)
                  : [
                      for (final (:heading, :tileCount) in state.sections)
                        TitledBucket(title: titles[heading]!, assetCount: tileCount),
                    ],
            );
          }),
          groupedTimelineProvider.overrideWith((ref) {
            return (
              everyPhoto: _timelineOf(ref, (groups) => groups.all, (state) => _undivided(state.groups.all.length)),
              groups: () => ref.read(paginatedSearchProvider).groups,
            );
          }),
        ],
        child: Timeline(
          groupBy: GroupAssetsBy.none,
          appBar: null,
          bottomSheet: const GeneralBottomSheet(minChildSize: 0.20),
          snapToMonth: false,
          loadingWidget: Align(alignment: Alignment.topCenter, child: header),
          topSliverWidget: SliverFloatingHeader(child: header),
          bottomSliverWidget: _bottomWidget(context, isLoading: isLoading, hasMore: hasMore),
        ),
      ),
    );
  }
}

class _SearchNoResults extends StatelessWidget {
  const _SearchNoResults();

  @override
  Widget build(BuildContext context) {
    return SliverFillRemaining(
      hasScrollBody: false,
      child: Container(
        alignment: Alignment.center,
        padding: const EdgeInsets.all(48),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.search_off_rounded, size: 72, color: context.colorScheme.onSurfaceVariant),
            const SizedBox(height: 24),
            Text(
              context.t.search_no_result,
              textAlign: TextAlign.center,
              style: context.textTheme.bodyLarge?.copyWith(color: context.colorScheme.onSurfaceVariant),
            ),
          ],
        ),
      ),
    );
  }
}

class _EmptySearch extends StatelessWidget {
  final void Function(FilterSuggestion suggestion) onFilterTapped;

  const _EmptySearch({required this.onFilterTapped});

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      const SizedBox(height: 16),
      NamedFilters(onTapped: onFilterTapped),
      const SizedBox(height: 12),
      const Padding(
        padding: EdgeInsets.symmetric(horizontal: kFloatingSurfaceMargin),
        child: _QuickLinkList(),
      ),
    ],
  );
}

class _QuickLinkList extends StatelessWidget {
  const _QuickLinkList();

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: ShapeDecoration(
        shape: context.grained(
          RoundedRectangleBorder(
            borderRadius: const BorderRadius.all(Radius.circular(20)),
            side: BorderSide(color: context.colorScheme.outline.withAlpha(10), width: 1),
          ),
        ),
        gradient: LinearGradient(
          colors: [
            context.colorScheme.primary.withAlpha(10),
            context.colorScheme.primary.withAlpha(15),
            context.colorScheme.primary.withAlpha(20),
          ],
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
        ),
      ),
      child: Column(
        children: [
          _QuickLink(
            title: context.t.recently_taken,
            icon: Icons.schedule_outlined,
            isTop: true,
            onTap: () => context.pushRoute(const RecentlyTakenRoute()),
          ),
          _QuickLink(
            title: context.t.recently_added,
            icon: Icons.upload_outlined,
            onTap: () => context.pushRoute(const RecentlyAddedRoute()),
          ),
          _QuickLink(
            title: context.t.videos,
            icon: Icons.play_circle_outline_rounded,
            onTap: () => context.pushRoute(const VideoRoute()),
          ),
          _QuickLink(
            title: context.t.favorites,
            icon: Icons.favorite_border_rounded,
            isBottom: true,
            onTap: () => context.pushRoute(const FavoriteRoute()),
          ),
        ],
      ),
    );
  }
}

class _QuickLink extends StatelessWidget {
  final String title;
  final IconData icon;
  final VoidCallback onTap;
  final bool isTop;
  final bool isBottom;

  const _QuickLink({
    required this.title,
    required this.icon,
    required this.onTap,
    this.isTop = false,
    this.isBottom = false,
  });

  @override
  Widget build(BuildContext context) {
    final borderRadius = BorderRadius.only(
      topLeft: Radius.circular(isTop ? 20 : 0),
      topRight: Radius.circular(isTop ? 20 : 0),
      bottomLeft: Radius.circular(isBottom ? 20 : 0),
      bottomRight: Radius.circular(isBottom ? 20 : 0),
    );

    return ListTile(
      shape: RoundedRectangleBorder(borderRadius: borderRadius),
      leading: Icon(icon, size: 26),
      title: Text(title, style: context.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w500)),
      onTap: onTap,
    );
  }
}
