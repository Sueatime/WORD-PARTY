// Combine scores recorded before and after Spot the Difference was renamed.
(function () {
  window.loadSpotDifferenceScores = async function (url, key, month) {
    var totals = new Map();
    var pageSize = 500, offset = 0;
    for (;;) {
      var response = await fetch(url + "/rest/v1/leaderboard_game_totals?month=eq." + month +
        "&game=in.(Spot%20the%20Odd,Spot%20the%20Difference)" +
        "&select=viewer_name,total&order=viewer_name.asc,game.asc&limit=" + pageSize + "&offset=" + offset,
        { headers: { apikey: key } });
      if (!response.ok) throw new Error("Could not load Spot the Difference scores");
      var rows = await response.json();
      rows.forEach(function (row) {
        totals.set(row.viewer_name, (totals.get(row.viewer_name) || 0) + Number(row.total));
      });
      if (rows.length < pageSize) break;
      offset += rows.length;
    }
    return Array.from(totals, function (entry) {
      return { game: "Spot the Difference", viewer_name: entry[0], total: entry[1] };
    }).sort(function (a, b) {
      return b.total - a.total || (a.viewer_name < b.viewer_name ? -1 : a.viewer_name > b.viewer_name ? 1 : 0);
    });
  };
})();
